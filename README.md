<p align="center"><img src="branding/quence-notes-logo.svg" width="96" alt="QuenceNotes"></p>

# QuenceNotes

A fast, minimal notepad with tabs. It works like the Windows 11 Notepad and looks like the rest of the Quence apps.

## Features

- **Tabs** you can reorder, middle-click to close, and right-click for more. Open several windows with `Ctrl+Shift+N`.
- **Your tabs come back.** Unsaved text survives closing the app and is restored on the next start.
- **Find and replace** with match case, whole word and wrap around, a live match count, and the current match highlighted.
- **Go to line**, **word wrap**, **zoom** (`Ctrl` + wheel, `Ctrl+` `+`/`-`/`0`), and **Time/Date** (`F5`).
- **Status bar** with line and column, character count, zoom, line endings and encoding. Click the last two to change them.
- **Encodings** UTF-8, UTF-8 with BOM, UTF-16 LE/BE and ANSI are detected on open and kept on save. **Line endings** (CRLF, LF, CR) are kept too.
- **Changed on disk?** A file edited by another program reloads on its own, or asks first if you have unsaved changes.
- Drag files in, open them from the command line, or set QuenceNotes as the program for `.txt` files. Dark, light or system theme.

## Shortcuts

| | |
|---|---|
| New tab / window | `Ctrl+N` / `Ctrl+Shift+N` |
| Open / Save / Save as / Save all | `Ctrl+O` / `Ctrl+S` / `Ctrl+Shift+S` / `Ctrl+Alt+S` |
| Close tab / window | `Ctrl+W` / `Ctrl+Shift+W` |
| Next / previous tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| Find / Replace / Go to | `Ctrl+F` / `Ctrl+H` / `Ctrl+G` |
| Find next / previous | `F3` / `Shift+F3` |
| Print | `Ctrl+P` |

On macOS use `⌘` instead of `Ctrl`.

## Download

Installers for Windows, macOS and Linux are on the [releases page](../../releases). The builds are not code-signed, so Windows SmartScreen and macOS Gatekeeper will ask you to confirm the first launch.

## Develop

```sh
npm install
npm start          # build and run
npm run typecheck
npm test           # unit tests (encodings, line endings, find)
npm run e2e        # drives the real app; on Linux run it under xvfb-run
```

Releases are built by GitHub Actions when a `v*` tag is pushed.

Electron + TypeScript, no UI framework. The editor is a native `<textarea>`, so typing, undo and large files stay fast.

## License

MIT
