import type { EditorError } from '@funa-cms/shared'
import { Component, type ReactNode, useEffect } from 'react'

/**
 * What happens when the visual editor goes wrong. A fault that stops it leaves the rest of the page
 * standing, with the way back to the page builder; a fault it survives is only reported. Reports go to
 * the server's log, a few per visit at most.
 */

export const MAX_REPORTS = 5

export type Report = (error: EditorError) => void

/** Reports each different fault once, and no more than a few in all. */
export function reporter(send: (error: EditorError) => unknown): Report {
  const seen = new Set<string>()
  return (error) => {
    if (seen.size >= MAX_REPORTS || seen.has(error.message)) return
    seen.add(error.message)
    try {
      // A report that can't be sent is dropped: it must never be a fault of its own.
      void Promise.resolve(send(error)).catch(() => {})
    } catch {}
  }
}

export function errorOf(kind: EditorError['kind'], thrown: unknown, postId: string | null) {
  const error = thrown instanceof Error ? thrown : new Error(String(thrown))
  const report: EditorError = { kind, message: error.message.slice(0, 500) }
  if (error.stack) report.stack = error.stack.slice(0, 4000)
  if (postId) report.postId = postId
  return report
}

/** Reports faults that happen outside drawing, such as in a click or a timer, while the editor is open. */
export function useFaultReports(report: Report, open: boolean, postId: string | null): void {
  useEffect(() => {
    if (!open) return
    const onError = (event: ErrorEvent) =>
      report(errorOf('failed', event.error ?? event.message, postId))
    const onRejection = (event: PromiseRejectionEvent) =>
      report(errorOf('failed', event.reason, postId))
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [report, open, postId])
}

interface GuardProps {
  report: Report
  postId: string | null
  onClose: () => void
  children: ReactNode
}

export class EditorGuard extends Component<GuardProps, { stopped: boolean }> {
  override state = { stopped: false }

  static getDerivedStateFromError() {
    return { stopped: true }
  }

  override componentDidCatch(error: unknown) {
    this.props.report(errorOf('stopped', error, this.props.postId))
  }

  override render() {
    if (!this.state.stopped) return this.props.children
    return (
      <div role="alert" className="alert alert-warning flex flex-wrap items-center gap-3">
        <span className="min-w-0 flex-1 whitespace-normal">
          The new editor stopped working. What you changed before that is kept, and the page builder
          below still works.
        </span>
        <button type="button" className="btn btn-sm" onClick={this.props.onClose}>
          Close the new editor
        </button>
      </div>
    )
  }
}
