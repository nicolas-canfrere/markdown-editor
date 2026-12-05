# AGENTS.md

Instructions for coding agents working on this repository.

## Overview

Linux desktop Markdown editor. Electron main process + a single sandboxed renderer page.
No framework, no TypeScript, no test suite. UI strings are in French; code, identifiers and comments in English.

## Layout

| Path | Role |
|---|---|
| `main.js` | Main process: window, native menu, settings, file I/O, dialogs, single-instance handling, IPC handlers. |
| `preload.js` | Exposes `window.api` through `contextBridge`. Every IPC channel the renderer uses must be listed here. |
| `index.html` | Page shell and Content-Security-Policy. |
| `api-preview.html`, `src/api-preview/` | Sandboxed frame that renders OpenAPI (Swagger UI) and AsyncAPI documents, with its own CSP. Bundled into `dist/api-preview/`. |
| `src/renderer.js` | All renderer logic: CodeMirror editor, tabs, preview, shortcuts, commands. Bundled by esbuild into `dist/`. |
| `src/themes.css` | Built-in themes, as CSS variables under `:root[data-theme="<id>"]`. |
| `src/styles.css` | Layout and preview styles. Uses only theme variables, never raw colors. |
| `src/themes/solarized-dark.css` | Sample custom theme, copied into the user themes dir on first run. |
| `build/icon.svg`, `build/icon.png` | App icon (SVG source, 512×512 PNG used by the window and electron-builder). |
| `dist/` | Generated renderer bundle. Do not edit. |
| `release/` | Generated packages. Do not edit. |

## Commands

```bash
npm run build   # bundle src/renderer.js and src/api-preview/ -> dist/ (required after any renderer change)
npm start       # build + launch
npm run watch   # rebuild src/renderer.js on change (not the API preview frame)
npm run dist    # build + .deb and AppImage in release/
```

On Ubuntu, launching the npm-installed Electron needs `--no-sandbox` (or a root-owned, setuid `chrome-sandbox`). See README.

## Architecture rules

- **Security model**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. The renderer has no Node access; anything touching the filesystem or the OS goes through an `ipcMain.handle` in `main.js` and a matching entry in `preload.js`. Keep it that way.
- **Preview HTML** is always passed through `DOMPurify.sanitize` before insertion. Navigation and `window.open` are blocked in `main.js`; links are intercepted in the renderer and routed to `shell.openExternal` (http/https/mailto only) or `shell.openPath`.
- **API preview frame**: OpenAPI/AsyncAPI YAML or JSON files (detected by their top-level `openapi`/`swagger`/`asyncapi` key) are previewed in `<iframe sandbox="allow-scripts">`, so the frame has an opaque origin and no access to `window.api`. Its CSP allows `'unsafe-eval'` (needed by the AsyncAPI renderer's ajv); the main page's CSP must never get it. A sandboxed frame cannot load `file://`, so `main.js` serves `api-preview.html` and `dist/api-preview/` over `app://preview/` and nothing else. The renderer sends the document with `postMessage`; the frame sends back `ready` and external links to open.
- **State ownership**: the renderer owns tab state. The main process owns `settings.json` and is the only one writing it (`settings:set`). The menu is rebuilt on every settings change so radio/checkbox items stay in sync.
- **Menu → renderer**: menu items send `menu` events with an action string. Those actions map to the `commands` object in `src/renderer.js`.
- **Shortcuts**: menu items are built with `item()` and `registerAccelerator: false`. They only *display* the accelerator. App-wide keys are handled by the `SHORTCUTS` map in `src/renderer.js` (capture-phase `keydown`). Editing keys (undo, find, bold…) belong to CodeMirror keymaps. Adding a shortcut means updating both the menu label and one of those two places. Digits are matched on `e.code` so they work on AZERTY.
- **Editor/tabs**: one `EditorView`, one `EditorState` per tab, swapped with `view.setState`. Every state is built by `createState()`; per-view options (line wrapping) live in a `Compartment` and are reapplied on each tab switch. Dirty tracking compares `state.doc` with the saved `Text` (`doc.eq`).
- **Theming**: colors are CSS variables only. The CodeMirror theme and `HighlightStyle` reference `var(--…)`, so switching theme is just setting `data-theme` on `<html>`. A new variable must be added to every built-in theme and to the sample custom theme.
- **Closing**: the window `close` event is cancelled until the renderer has resolved unsaved tabs and saved the session, then it sends `app:close-ready`.

## Verifying changes

There are no automated tests. Verify by driving the real app over the Chrome DevTools Protocol:

```bash
npx electron . --no-sandbox --remote-debugging-port=9333 --user-data-dir=/tmp/me-test some.md
```

Then evaluate JS, send `Input.insertText` / `Input.dispatchKeyEvent`, and take screenshots (`Page.captureScreenshot`) through `http://127.0.0.1:9333/json`. Always use a throwaway `--user-data-dir` so real settings are not touched.

Known limits of this approach:

- Synthetic CDP key events do not trigger native menu accelerators. This is fine because shortcuts are handled in the renderer.
- `window.close()` from the page does not fire the BrowserWindow `close` event. To test the close/session flow, start with `--inspect=9229` and call `BrowserWindow.getAllWindows()[0].close()` in the main process.
- Native dialogs (open, save, unsaved-changes) block and cannot be driven over CDP.

## Icon

`build/icon.svg` is the source. No SVG rasterizer is installed on the dev machine; `build/icon.png` was produced by loading the SVG in an offscreen Electron `BrowserWindow` and saving `capturePage()` as a PNG. Regenerate the PNG whenever the SVG changes.

## Pitfalls

- `npx asar extract-file` writes into the current directory: never run it from the repo root (it overwrites `package.json`).
- Renderer dependencies are `devDependencies` on purpose: they are bundled into `dist/`, so electron-builder must not ship `node_modules`.
- The `.deb` target needs `author`, `homepage` and `build.linux.maintainer` in `package.json`.
- `userData` is `~/.config/markdown-editor` (the package `name`), both in dev and when packaged.
