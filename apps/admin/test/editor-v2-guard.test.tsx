import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import type { EditorError } from '@funa-cms/shared'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { EditorGuard, errorOf, MAX_REPORTS, reporter } from '../src/editor-v2/guard'

afterEach(cleanup)

function Broken(): never {
  throw new Error('canvas fell over')
}

describe('when the new editor goes wrong', () => {
  test('a fault that stops it is reported, and there is a way out', () => {
    const log = spyOn(console, 'error').mockImplementation(() => {})
    const sent: EditorError[] = []
    let closed = false
    render(
      <EditorGuard
        report={reporter((error) => sent.push(error))}
        postId="p1"
        onClose={() => {
          closed = true
        }}
      >
        <Broken />
      </EditorGuard>,
    )
    screen.getByRole('alert')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ kind: 'stopped', message: 'canvas fell over', postId: 'p1' })
    fireEvent.click(screen.getByRole('button', { name: 'Close the new editor' }))
    expect(closed).toBe(true)
    log.mockRestore()
  })

  test('each fault is sent once, a few at most, and a failed send is nothing', () => {
    const sent: string[] = []
    const report = reporter((error) => {
      sent.push(error.message)
      return Promise.reject(new Error('offline'))
    })
    for (let at = 0; at < MAX_REPORTS + 3; at += 1) {
      report(errorOf('failed', new Error(`fault ${at}`), null))
      report(errorOf('failed', new Error(`fault ${at}`), null))
    }
    expect(sent).toHaveLength(MAX_REPORTS)
    expect(errorOf('failed', 'x'.repeat(900), null).message).toHaveLength(500)
  })
})
