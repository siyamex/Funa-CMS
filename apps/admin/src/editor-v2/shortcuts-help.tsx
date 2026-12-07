import { Dialog } from '../components/ui'

const SHORTCUTS: [string, string][] = [
  ['Ctrl+Z', 'Undo'],
  ['Ctrl+Shift+Z or Ctrl+Y', 'Redo'],
  ['Ctrl+S', 'Save'],
  ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy, cut and paste, also on other pages'],
  ['Ctrl+D', 'Duplicate'],
  ['Delete', 'Delete the selected elements'],
  ['Esc', 'Select the parent, then nothing, then leave'],
  ['Alt+↑ / Alt+↓', 'Move the selected element up or down'],
  ['Shift+click', 'Add to or take from the selection'],
  ['Ctrl+1 / 2 / 3', 'Desktop, tablet, phone'],
  ['Ctrl++ / Ctrl+−', 'Zoom in and out'],
  ['?', 'This list'],
]

export function ShortcutsHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog
      open={open}
      title="Keyboard shortcuts"
      onClose={onClose}
      actions={
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      }
    >
      <p className="mb-2 text-sm opacity-70">They don’t work while you’re typing in a field.</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {SHORTCUTS.map(([keys, what]) => (
          <div key={keys} className="contents">
            <dt>
              <kbd className="kbd kbd-sm">{keys}</kbd>
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  )
}
