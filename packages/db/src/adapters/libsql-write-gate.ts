import type { Client, InStatement, Transaction, TransactionMode } from '@libsql/client'

/**
 * Serializes writers to a local libSQL database inside this process.
 *
 * The local driver is synchronous. When connection B waits for a lock held by an open transaction on
 * connection A, it blocks the JS thread inside the busy handler, and A can never reach its COMMIT
 * because that needs the same thread. The result is a frozen server for the whole busy timeout,
 * followed by SQLITE_BUSY. Queueing writers here means they wait asynchronously instead, so the
 * transaction holding the lock can finish. Reads skip the queue because WAL lets them run alongside a
 * writer. The busy timeout remains for contention from other processes, such as a CLI migration.
 */
function createGate(timeoutMs: number) {
  const waiters: Array<() => void> = []
  let locked = false

  const grantNext = () => {
    const next = waiters.shift()
    if (next) next()
    else locked = false
  }

  const makeRelease = () => {
    let released = false
    return () => {
      if (released) return
      released = true
      grantNext()
    }
  }

  return {
    acquire(): Promise<() => void> {
      if (!locked) {
        locked = true
        return Promise.resolve(makeRelease())
      }
      return new Promise((resolve, reject) => {
        const grant = () => {
          clearTimeout(timer)
          resolve(makeRelease())
        }
        const timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(grant), 1)
          reject(
            new Error(
              `Timed out after ${timeoutMs}ms waiting for the database write lock. A transaction is ` +
                'running too long, or code inside a transaction callback is using `db` rather than `tx`.',
            ),
          )
        }, timeoutMs)
        waiters.push(grant)
      })
    },
  }
}

const isReadOnly = (statement: InStatement): boolean => {
  const sql = typeof statement === 'string' ? statement : statement.sql
  return /^\s*(?:select|explain)\b/i.test(sql)
}

export function gateLocalWrites(client: Client, timeoutMs: number): Client {
  const gate = createGate(timeoutMs)

  const gated = async <T>(run: () => Promise<T>): Promise<T> => {
    const release = await gate.acquire()
    try {
      return await run()
    } finally {
      release()
    }
  }

  const holdUntilFinished = (tx: Transaction, release: () => void): Transaction => {
    const finishing = async (finish: () => Promise<void>) => {
      try {
        await finish()
      } finally {
        release()
      }
    }
    return {
      execute: (statement) => tx.execute(statement),
      batch: (statements) => tx.batch(statements),
      executeMultiple: (sql) => tx.executeMultiple(sql),
      commit: () => finishing(() => tx.commit()),
      rollback: () => finishing(() => tx.rollback()),
      close: () => {
        tx.close()
        release()
      },
      get closed() {
        return tx.closed
      },
    }
  }

  const transaction = async (mode?: TransactionMode): Promise<Transaction> => {
    if (mode === 'read') return client.transaction('read')
    const release = await gate.acquire()
    try {
      return holdUntilFinished(await client.transaction(mode ?? 'write'), release)
    } catch (error) {
      release()
      throw error
    }
  }

  const execute = ((statement: InStatement | string, args?: never) => {
    const run = () =>
      typeof statement === 'string' && args !== undefined
        ? client.execute(statement, args)
        : client.execute(statement)
    return isReadOnly(statement) ? run() : gated(run)
  }) as Client['execute']

  return {
    execute,
    batch: (statements, mode) =>
      mode === 'read'
        ? client.batch(statements, mode)
        : gated(() => client.batch(statements, mode)),
    migrate: (statements) => gated(() => client.migrate(statements)),
    transaction: transaction as Client['transaction'],
    executeMultiple: (sql) => gated(() => client.executeMultiple(sql)),
    sync: () => client.sync(),
    close: () => client.close(),
    reconnect: () => client.reconnect(),
    get closed() {
      return client.closed
    },
    get protocol() {
      return client.protocol
    },
  }
}
