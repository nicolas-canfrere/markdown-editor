const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, shell } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const BUILTIN_THEMES = [
  { id: 'light', label: 'Clair' },
  { id: 'dark', label: 'Sombre' },
  { id: 'sepia', label: 'Sépia' },
  { id: 'nord', label: 'Nord' },
  { id: 'dracula', label: 'Dracula' },
  { id: 'github-dark', label: 'GitHub sombre' },
  { id: 'gruvbox-dark', label: 'Gruvbox sombre' },
  { id: 'gruvbox-light', label: 'Gruvbox clair' },
];
const MD_EXTENSIONS = ['md', 'markdown', 'mdown', 'mkd', 'mdx', 'txt'];
const YAML_EXTENSIONS = ['yaml', 'yml'];
const JSON_EXTENSIONS = ['json'];
const MD_FILTERS = [
  { name: 'Markdown, YAML et JSON', extensions: [...MD_EXTENSIONS, ...YAML_EXTENSIONS, ...JSON_EXTENSIONS] },
  { name: 'Markdown', extensions: MD_EXTENSIONS },
  { name: 'YAML', extensions: YAML_EXTENSIONS },
  { name: 'JSON', extensions: JSON_EXTENSIONS },
  { name: 'Tous les fichiers', extensions: ['*'] },
];
const DEFAULTS = {
  theme: 'light',
  viewMode: 'split',
  fontSize: 15,
  wrap: true,
  splitRatio: 0.5,
  bounds: { width: 1200, height: 800 },
  maximized: false,
  session: { files: [], active: 0 },
  explorerRoot: null,
  explorerVisible: false,
  explorerWidth: 240,
  explorerExpanded: [],
};
const DOC_EXTENSIONS = new Set(MD_FILTERS[0].extensions);

let settings;
let win = null;
let allowClose = false;

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const themesDir = () => path.join(app.getPath('userData'), 'themes');

function loadSettings() {
  try {
    settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
  } catch {
    settings = { ...DEFAULTS };
  }
}

function saveSettings() {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
}

function ensureThemesDir() {
  if (fs.existsSync(themesDir())) return;
  fs.mkdirSync(themesDir(), { recursive: true });
  const sample = path.join(__dirname, 'src', 'themes', 'solarized-dark.css');
  fs.writeFileSync(path.join(themesDir(), 'solarized-dark.css'), fs.readFileSync(sample));
}

function customThemes() {
  try {
    return fs
      .readdirSync(themesDir())
      .filter((f) => f.endsWith('.css'))
      .sort()
      .map((f) => ({
        id: path.basename(f, '.css'),
        label: path.basename(f, '.css'),
        css: fs.readFileSync(path.join(themesDir(), f), 'utf8'),
      }));
  } catch {
    return [];
  }
}

function filesFromArgv(argv, cwd) {
  return argv
    .slice(app.isPackaged ? 1 : 2)
    .filter((a) => !a.startsWith('-'))
    .map((a) => path.resolve(cwd, a))
    .filter((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });
}

// Directories and Markdown/YAML/JSON files of one directory, hidden entries excluded,
// directories first. Symlinks are followed.
async function listDir(dir) {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const items = await Promise.all(entries
    .filter((e) => !e.name.startsWith('.'))
    .map(async (e) => {
      const p = path.join(dir, e.name);
      let isDir = e.isDirectory();
      if (e.isSymbolicLink()) {
        try {
          isDir = (await fsp.stat(p)).isDirectory();
        } catch {
          return null; // dangling link
        }
      }
      if (!isDir && !DOC_EXTENSIONS.has(path.extname(e.name).slice(1).toLowerCase())) return null;
      return { name: e.name, path: p, dir: isDir };
    }));
  return items
    .filter(Boolean)
    .sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

async function readDoc(p) {
  const [content, stat] = await Promise.all([fsp.readFile(p, 'utf8'), fsp.stat(p)]);
  return { path: p, content, mtime: stat.mtimeMs };
}

// The API preview frame is sandboxed (opaque origin), and Chromium refuses to
// load file:// resources from such a frame. Its few files are served over
// app://preview/ instead; nothing else of the app is reachable this way.
const PREVIEW_SCHEME = 'app';
const PREVIEW_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
protocol.registerSchemesAsPrivileged([{ scheme: PREVIEW_SCHEME, privileges: { standard: true, secure: true } }]);

async function servePreviewFile(request) {
  const rel = decodeURIComponent(new URL(request.url).pathname); // dot segments already resolved
  const allowed = rel === '/api-preview.html' || rel.startsWith('/dist/api-preview/');
  const type = PREVIEW_TYPES[path.extname(rel)];
  if (!allowed || !type) return new Response(null, { status: 404 });
  try {
    return new Response(await fsp.readFile(path.join(__dirname, rel)), { headers: { 'content-type': type } });
  } catch {
    return new Response(null, { status: 404 });
  }
}

const send = (channel, ...args) => win && win.webContents.send(channel, ...args);

// Watch the parent directory, not the file: most editors save by writing a temp
// file and renaming it over the original, which would orphan a file watcher.
const dirWatchers = new Map(); // dir -> { watcher, names: Set, timers: Map }
const CHANGE_DEBOUNCE_MS = 200;

const treeWatchers = new Map(); // dir -> { watcher, timer }

// Notify the renderer when the content of one of these directories changes.
function watchDirs(dirs) {
  const wanted = new Set(dirs);
  for (const [dir, entry] of treeWatchers) {
    if (wanted.has(dir)) continue;
    entry.watcher.close();
    clearTimeout(entry.timer);
    treeWatchers.delete(dir);
  }
  for (const dir of wanted) {
    if (treeWatchers.has(dir)) continue;
    const entry = { watcher: null, timer: null };
    try {
      entry.watcher = fs.watch(dir, () => {
        clearTimeout(entry.timer);
        entry.timer = setTimeout(() => send('dir:changed', dir), CHANGE_DEBOUNCE_MS);
      });
    } catch {
      continue;
    }
    entry.watcher.on('error', () => {
      entry.watcher.close();
      treeWatchers.delete(dir);
      send('dir:changed', dir); // let the renderer find out the directory is gone
    });
    treeWatchers.set(dir, entry);
  }
}

function watchFiles(paths) {
  const wanted = new Map();
  for (const p of paths) {
    const dir = path.dirname(p);
    if (!wanted.has(dir)) wanted.set(dir, new Set());
    wanted.get(dir).add(path.basename(p));
  }
  for (const [dir, entry] of dirWatchers) {
    if (wanted.has(dir)) continue;
    entry.watcher.close();
    entry.timers.forEach(clearTimeout);
    dirWatchers.delete(dir);
  }
  for (const [dir, names] of wanted) {
    const existing = dirWatchers.get(dir);
    if (existing) {
      existing.names = names;
      continue;
    }
    const entry = { watcher: null, names, timers: new Map() };
    try {
      entry.watcher = fs.watch(dir, (_event, name) => {
        if (!name || !entry.names.has(name)) return;
        clearTimeout(entry.timers.get(name));
        entry.timers.set(name, setTimeout(() => {
          entry.timers.delete(name);
          send('file:changed', path.join(dir, name));
        }, CHANGE_DEBOUNCE_MS));
      });
    } catch {
      continue; // directory gone or unreadable: the focus check still covers it
    }
    entry.watcher.on('error', () => {
      entry.watcher.close();
      dirWatchers.delete(dir);
    });
    dirWatchers.set(dir, entry);
  }
}
const menuAction = (action) => () => send('menu', action);
const item = (label, accelerator, action, extra = {}) => ({
  label,
  accelerator,
  registerAccelerator: false,
  click: menuAction(action),
  ...extra,
});

function buildMenu() {
  const themeItem = (t) => ({
    label: t.label,
    type: 'radio',
    checked: settings.theme === t.id,
    click: menuAction(`theme:${t.id}`),
  });
  const custom = customThemes();
  const template = [
    {
      label: '&Fichier',
      submenu: [
        item('Nouveau', 'CmdOrCtrl+N', 'new'),
        item('Ouvrir…', 'CmdOrCtrl+O', 'open'),
        item('Ouvrir un dossier…', 'CmdOrCtrl+Shift+O', 'openFolder'),
        { type: 'separator' },
        item('Enregistrer', 'CmdOrCtrl+S', 'save'),
        item('Enregistrer sous…', 'CmdOrCtrl+Shift+S', 'saveAs'),
        item('Tout enregistrer', 'CmdOrCtrl+Alt+S', 'saveAll'),
        { type: 'separator' },
        item("Fermer l'onglet", 'CmdOrCtrl+W', 'closeTab'),
        { type: 'separator' },
        { label: 'Quitter', accelerator: 'CmdOrCtrl+Q', click: () => win && win.close() },
      ],
    },
    {
      label: '&Édition',
      submenu: [
        item('Annuler', 'CmdOrCtrl+Z', 'undo'),
        item('Rétablir', 'CmdOrCtrl+Shift+Z', 'redo'),
        { type: 'separator' },
        { role: 'cut', label: 'Couper' },
        { role: 'copy', label: 'Copier' },
        { role: 'paste', label: 'Coller' },
        { role: 'selectAll', label: 'Tout sélectionner' },
        { type: 'separator' },
        item('Rechercher / Remplacer', 'CmdOrCtrl+F', 'find'),
        { type: 'separator' },
        item('Gras', 'CmdOrCtrl+B', 'bold'),
        item('Italique', 'CmdOrCtrl+I', 'italic'),
        item('Code', 'CmdOrCtrl+E', 'code'),
        item('Lien', 'CmdOrCtrl+K', 'link'),
      ],
    },
    {
      label: '&Affichage',
      submenu: [
        item('Markdown seul', 'CmdOrCtrl+1', 'view:editor', { type: 'radio', checked: settings.viewMode === 'editor' }),
        item('Markdown + aperçu', 'CmdOrCtrl+2', 'view:split', { type: 'radio', checked: settings.viewMode === 'split' }),
        item('Aperçu seul', 'CmdOrCtrl+3', 'view:preview', { type: 'radio', checked: settings.viewMode === 'preview' }),
        { type: 'separator' },
        item('Explorateur', 'CmdOrCtrl+Shift+E', 'toggleExplorer', { type: 'checkbox', checked: settings.explorerVisible }),
        { type: 'separator' },
        {
          label: 'Thème',
          submenu: [
            ...BUILTIN_THEMES.map(themeItem),
            ...(custom.length ? [{ type: 'separator' }, ...custom.map(themeItem)] : []),
            { type: 'separator' },
            { label: 'Ouvrir le dossier des thèmes', click: () => shell.openPath(themesDir()) },
            { label: 'Recharger les thèmes', click: menuAction('reloadThemes') },
          ],
        },
        { type: 'separator' },
        item('Retour à la ligne', 'Alt+Z', 'wrap', { type: 'checkbox', checked: settings.wrap }),
        item('Agrandir le texte', 'CmdOrCtrl+=', 'fontInc'),
        item('Réduire le texte', 'CmdOrCtrl+-', 'fontDec'),
        item('Taille par défaut', 'CmdOrCtrl+0', 'fontReset'),
        { type: 'separator' },
        item('Onglet suivant', 'Ctrl+Tab', 'nextTab'),
        item('Onglet précédent', 'Ctrl+Shift+Tab', 'prevTab'),
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Plein écran' },
        { role: 'toggleDevTools', label: 'Outils de développement' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  win = new BrowserWindow({
    ...settings.bounds,
    minWidth: 480,
    minHeight: 320,
    show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    backgroundColor: settings.theme === 'light' ? '#ffffff' : '#1e1f22',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (settings.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'index.html'));

  // Nothing ever navigates away from the app page.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  win.on('close', (e) => {
    if (!allowClose) {
      e.preventDefault();
      send('app:request-close');
      return;
    }
    settings.maximized = win.isMaximized();
    if (!settings.maximized) settings.bounds = win.getBounds();
    saveSettings();
  });
  win.on('closed', () => (win = null));
}

ipcMain.handle('app:init', () => ({
  settings,
  themes: { builtin: BUILTIN_THEMES, custom: customThemes() },
  argvFiles: filesFromArgv(process.argv, process.cwd()),
}));

ipcMain.handle('settings:set', (_e, partial) => {
  settings = { ...settings, ...partial };
  saveSettings();
  buildMenu();
});

ipcMain.handle('themes:list', () => {
  buildMenu();
  return customThemes();
});

ipcMain.handle('dialog:open', async () => {
  const res = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'multiSelections'],
    filters: MD_FILTERS,
  });
  return res.canceled ? [] : res.filePaths;
});

ipcMain.handle('dialog:openFolder', async (_e, defaultPath) => {
  const res = await dialog.showOpenDialog(win, {
    properties: ['openDirectory'],
    defaultPath: defaultPath || undefined,
  });
  return res.canceled ? null : res.filePaths[0];
});

ipcMain.handle('dialog:saveAs', async (_e, defaultPath) => {
  const res = await dialog.showSaveDialog(win, { defaultPath, filters: MD_FILTERS });
  if (res.canceled || !res.filePath) return null;
  return path.extname(res.filePath) ? res.filePath : `${res.filePath}.md`;
});

ipcMain.handle('dialog:unsaved', async (_e, name) => {
  const res = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: ['Enregistrer', 'Ne pas enregistrer', 'Annuler'],
    defaultId: 0,
    cancelId: 2,
    message: `Enregistrer les modifications de « ${name} » ?`,
    detail: 'Vos modifications seront perdues si vous ne les enregistrez pas.',
  });
  return res.response; // 0 save, 1 discard, 2 cancel
});

ipcMain.handle('dialog:confirm', async (_e, message, detail) => {
  const res = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['Oui', 'Non'],
    defaultId: 0,
    cancelId: 1,
    message,
    detail,
  });
  return res.response === 0;
});

ipcMain.handle('dialog:error', (_e, message, detail) => {
  dialog.showMessageBox(win, { type: 'error', message, detail });
});

ipcMain.handle('file:read', (_e, p) => readDoc(p));

ipcMain.handle('file:write', async (_e, p, content) => {
  await fsp.writeFile(p, content, 'utf8');
  return (await fsp.stat(p)).mtimeMs;
});

ipcMain.handle('dir:list', (_e, dir) => listDir(dir));

ipcMain.handle('dirs:watch', (_e, dirs) => watchDirs(dirs));

ipcMain.handle('files:watch', (_e, paths) => watchFiles(paths));

ipcMain.handle('file:mtimes', (_e, paths) =>
  Promise.all(paths.map((p) => fsp.stat(p).then((s) => s.mtimeMs, () => null))),
);

ipcMain.handle('shell:openExternal', (_e, url) => {
  if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
});

ipcMain.handle('shell:openPath', (_e, p) => shell.openPath(p));

ipcMain.on('app:close-ready', () => {
  allowClose = true;
  if (win) win.close();
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv, cwd) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const files = filesFromArgv(argv, cwd);
    if (files.length) send('open-paths', files);
  });

  app.whenReady().then(() => {
    protocol.handle(PREVIEW_SCHEME, servePreviewFile);
    loadSettings();
    ensureThemesDir();
    buildMenu();
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
