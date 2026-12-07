# The new visual editor

A full-screen editor where you build a page by clicking and dragging on the page itself. It's marked
**beta**. The page builder is still there, and both edit the same pages, so you can move between them.

## Turning it on

Under **Settings → Editor**, either:

- **Turn it on for me**: only you see the button, or
- **Turn it on for everyone who edits pages**.

Then open a page, choose **Design**, and press **Open the new editor (beta)**. To go back to how things
were, turn both off. Nothing about your pages needs undoing.

## Finding your way

| Where  | What it's for                                                                                        |
| ------ | ---------------------------------------------------------------------------------------------------- |
| Left   | **Add** elements and ready-made blocks, add **Sections**, see the page as **Layers**, pick **Media** |
| Middle | The page, as visitors see it, at desktop, tablet or phone width                                      |
| Right  | The selected element's **Content**, **Style** and **Advanced** settings                              |
| Top    | Device, zoom, undo and redo, history, and **Save** or **Publish**                                    |

- Click an element to select it. Drag it, or something from the left, to where you want it.
- Double-click words to change them on the page.
- Right-click for copy, paste, copy style, duplicate and more.
- A change made while looking at tablet or phone width applies to that size.

## Saving and publishing

**A page that isn't published** saves as you work.

**A published or scheduled page** keeps your changes as a draft. Visitors go on seeing the page as it
was until you press **Publish**. If you leave and come back, you're offered **Continue with them** or
**Discard them**.

**Two people on one page:** the second sees who is editing it and can only look. **Take over** moves
editing to them.

**If the browser closes or the connection drops** before a save, the next visit offers to bring your
changes back. This copy is kept in that browser only.

**History** (top bar) lists earlier saved versions, with a preview and a way to restore one.

## Keyboard shortcuts

Press **?** in the editor for this list. On a Mac, use ⌘ for Ctrl.

| Keys                     | What they do                                |
| ------------------------ | ------------------------------------------- |
| Ctrl+Z                   | Undo                                        |
| Ctrl+Shift+Z or Ctrl+Y   | Redo                                        |
| Ctrl+S                   | Save                                        |
| Ctrl+C / Ctrl+X / Ctrl+V | Copy, cut and paste, also on other pages    |
| Ctrl+D                   | Duplicate                                   |
| Delete                   | Delete the selected elements                |
| Esc                      | Select the parent, then nothing, then leave |
| Alt+↑ / Alt+↓            | Move the selected element up or down        |
| Shift+click              | Add to or take from the selection           |
| Ctrl+1 / 2 / 3           | Desktop, tablet, phone                      |
| Ctrl++ / Ctrl+−          | Zoom in and out                             |

## If something goes wrong

If the editor stops, a message appears with a button to close it, and the page builder works as before.
Whoever runs the site will find the fault in the server's log, on a line starting `[editor]`. It holds
the error, the page's id and the user's id, not the page's words.

## For whoever runs the site

- Upgrading adds two database tables (drafts and edit locks). Run the database migration as usual.
- Before turning the editor on for everyone, check your existing pages open in it unchanged:
  `bun run --cwd apps/server check:pages`. It only reads.
- Browser tests of the editor, against a development site with the CMS and website running:
  `E2E_EMAIL=… E2E_PASSWORD=… bun run e2e`. They make pages and delete them again.
