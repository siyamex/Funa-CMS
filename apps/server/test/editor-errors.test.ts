import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { noteReport, REPORTS_PER_MINUTE } from '../src/services/editor-errors'
import { ADMIN, startTestServer, type TestServer } from './helpers'

describe('reports from the visual editor', () => {
  let server: TestServer
  let cookie = ''
  const send = (body: unknown, as = cookie) =>
    server.request('/api/me/editor-error', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: as, origin: 'http://localhost' },
      body: JSON.stringify(body),
    })

  beforeAll(async () => {
    server = await startTestServer('libsql')
    await server.setUp()
    cookie = await server.signIn(ADMIN.email, ADMIN.password)
  }, 60_000)
  afterAll(() => server.stop())

  test('a signed-in person’s report is logged on one line', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {})
    const response = await send({ kind: 'stopped', message: 'bad\n[error] forged' })
    expect(response.status).toBe(204)
    const line = String(log.mock.calls.at(-1)?.[0])
    expect(line.startsWith('[editor] ')).toBe(true)
    expect(line).not.toContain('\n')
    log.mockRestore()
  })

  test('nobody signed out, and nothing oversized or unknown, gets into the log', async () => {
    expect((await send({ kind: 'failed', message: 'x' }, '')).status).toBe(401)
    expect((await send({ kind: 'failed', message: 'x'.repeat(501) })).status).toBe(400)
    expect((await send({ kind: 'failed', message: 'x', extra: 1 })).status).toBe(400)
  })

  test('one person can only add so much in a minute', () => {
    const log = spyOn(console, 'error').mockImplementation(() => {})
    const report = { kind: 'failed', message: 'again' } as const
    for (let at = 0; at < REPORTS_PER_MINUTE; at += 1)
      expect(noteReport('u1', report, 1000)).toBe(true)
    expect(noteReport('u1', report, 2000)).toBe(false)
    expect(noteReport('u2', report, 2000)).toBe(true)
    expect(noteReport('u1', report, 70_000)).toBe(true)
    log.mockRestore()
  })
})
