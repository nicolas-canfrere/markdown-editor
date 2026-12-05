import { EditorState, EditorSelection, Compartment } from '@codemirror/state';
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  drawSelection, dropCursor, rectangularSelection, crosshairCursor, highlightSpecialChars,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, undo, redo } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches, openSearchPanel } from '@codemirror/search';
import {
  syntaxHighlighting, HighlightStyle, bracketMatching, indentOnInput, ensureSyntaxTree,
} from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { yaml } from '@codemirror/lang-yaml';
import { json } from '@codemirror/lang-json';
import { linter, lintGutter } from '@codemirror/lint';
import { parseAllDocuments } from 'yaml';
import { languages } from '@codemirror/language-data';
import { tags as t } from '@lezer/highlight';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';

const api = window.api;
const $ = (sel) => document.querySelector(sel);
const els = {
  tabs: $('#tabs'),
  workspace: $('#workspace'),
  editorPane: $('#editor-pane'),
  previewPane: $('#preview-pane'),
  preview: $('#preview'),
  apiPreview: $('#api-preview'),
  splitter: $('#splitter'),
  empty: $('#empty'),
  explorer: $('#explorer'),
  explorerSplitter: $('#explorer-splitter'),
  explorerTitle: $('#explorer-title'),
  explorerTree: $('#explorer-tree'),
  explorerEmpty: $('#explorer-empty'),
  customThemes: $('#custom-themes'),
  statusPath: $('#status-path'),
  statusPos: $('#status-pos'),
  statusWords: $('#status-words'),
};

const DEFAULT_FONT_SIZE = 15;
let settings;
let themes;
let tabs = [];
let active = null;
let tabSeq = 0;
let untitledSeq = 0;

// ---------------------------------------------------------------- editor

const highlightStyle = HighlightStyle.define([
  { tag: t.heading1, color: 'var(--md-heading)', fontWeight: '700', fontSize: '1.45em' },
  { tag: t.heading2, color: 'var(--md-heading)', fontWeight: '700', fontSize: '1.3em' },
  { tag: t.heading3, color: 'var(--md-heading)', fontWeight: '700', fontSize: '1.15em' },
  { tag: [t.heading4, t.heading5, t.heading6], color: 'var(--md-heading)', fontWeight: '700' },
  { tag: t.emphasis, color: 'var(--md-emphasis)', fontStyle: 'italic' },
  { tag: t.strong, color: 'var(--md-strong)', fontWeight: '700' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.link, color: 'var(--md-link)', textDecoration: 'underline' },
  { tag: t.url, color: 'var(--md-url)' },
  { tag: t.monospace, color: 'var(--md-code)' },
  { tag: t.quote, color: 'var(--md-quote)', fontStyle: 'italic' },
  { tag: [t.processingInstruction, t.labelName], color: 'var(--md-meta)' },
  { tag: t.contentSeparator, color: 'var(--md-meta)', fontWeight: '700' },
  { tag: [t.escape, t.character], color: 'var(--hl-number)' },
  // Fenced code blocks (nested languages)
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword], color: 'var(--hl-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--hl-string)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--hl-comment)', fontStyle: 'italic' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--hl-number)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--hl-function)' },
  { tag: [t.typeName, t.className, t.namespace], color: 'var(--hl-type)' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--hl-attr)' },
  { tag: t.tagName, color: 'var(--hl-tag)' },
  { tag: t.invalid, color: 'var(--danger)' },
]);

const editorTheme = EditorView.theme({
  '&': { height: '100%', color: 'var(--fg)', backgroundColor: 'var(--bg)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
  '.cm-content': { caretColor: 'var(--cursor)', padding: '16px 0' },
  '.cm-line': { padding: '0 24px 0 6px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--cursor)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: 'var(--selection)' },
  '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--gutter-fg)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--line-active)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--line-active)', color: 'var(--fg)' },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--accent) 25%, transparent)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'color-mix(in srgb, var(--accent) 50%, transparent)' },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--accent) 15%, transparent)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'color-mix(in srgb, var(--accent) 25%, transparent)' },
  '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--fg)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-textfield': { backgroundColor: 'var(--bg)', color: 'var(--fg)', border: '1px solid var(--border)', borderRadius: '4px' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--tab-active)', color: 'var(--fg)', border: '1px solid var(--border)', borderRadius: '4px' },
  '.cm-panel.cm-search label': { fontSize: '90%' },
  '.cm-tooltip': { backgroundColor: 'var(--panel)', color: 'var(--fg)', border: '1px solid var(--border)' },
  '.cm-diagnostic-error': { borderLeftColor: 'var(--danger)' },
});

const formattingKeymap = [
  { key: 'Mod-b', run: () => toggleMark('**') },
  { key: 'Mod-i', run: () => toggleMark('*') },
  { key: 'Mod-e', run: () => toggleMark('`') },
  { key: 'Mod-k', run: () => insertLink() },
];

const wrapCompartment = new Compartment();
const wrapExtension = () => (settings?.wrap ? EditorView.lineWrapping : []);

// YAML and JSON data files get their own highlighting and validation, no
// preview and no Markdown formatting. Returns 'yaml', 'json' or null.
function dataFormat(tab) {
  const m = /\.(ya?ml|json)$/i.exec(tab?.path || '');
  if (!m) return null;
  return m[1].toLowerCase() === 'json' ? 'json' : 'yaml';
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const kindOfKey = (key) => (key === 'asyncapi' ? 'asyncapi' : 'openapi');

// OpenAPI/Swagger and AsyncAPI documents are data files with a preview,
// recognised by their top-level version key.
function apiKind(tab) {
  const format = dataFormat(tab);
  if (!format) return null;
  const text = tab.state.doc.toString();
  if (format === 'yaml') {
    const m = /^(openapi|swagger|asyncapi)[ \t]*:/m.exec(text);
    return m ? kindOfKey(m[1]) : null;
  }
  const doc = parseJson(text);
  // While the JSON is invalid (mid-edit), keep the kind known so far.
  if (doc === undefined) return tab.apiKind ?? null;
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null;
  const key = ['openapi', 'swagger', 'asyncapi'].find((k) => Object.hasOwn(doc, k));
  return key ? kindOfKey(key) : null;
}
const languageCompartment = new Compartment();

// The highlighting parser is error-tolerant: real validation comes from the
// `yaml` package, whose error offsets are absolute in the source.
const yamlLinter = linter((v) => {
  const source = v.state.doc.toString();
  const max = source.length;
  return parseAllDocuments(source).flatMap((doc) => [
    ...doc.errors.map((e) => [e, 'error']),
    ...doc.warnings.map((e) => [e, 'warning']),
  ]).map(([e, severity]) => {
    const from = Math.min(e.pos[0], max);
    return {
      from,
      to: Math.max(from, Math.min(e.pos[1], max)),
      severity,
      // Drop the "at line X, column Y:" suffix and the code excerpt.
      message: e.message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, ''),
    };
  });
}, { delay: 300 });

// JSON.parse decides validity. Recent V8 messages do not always give the
// error offset (`Unexpected token ']', ..."` has none), so fall back to the
// first error node of the JSON syntax tree.
const jsonLinter = linter((v) => {
  const { state } = v;
  try {
    JSON.parse(state.doc.toString());
    return [];
  } catch (err) {
    let from = 0;
    const m = /at position (\d+)/.exec(err.message);
    if (m) {
      from = Math.min(+m[1], state.doc.length);
    } else {
      ensureSyntaxTree(state, state.doc.length, 200)?.iterate({
        enter: (node) => {
          if (!node.type.isError) return true;
          from = node.from;
          return false;
        },
      });
    }
    return [{
      from,
      to: Math.min(from + 1, state.doc.length),
      severity: 'error',
      // Drop the quoted excerpt and the "in JSON at position N (line L column C)" tail.
      message: err.message.replace(/, (\.\.\.)?".*$/s, '').replace(/ in JSON at position \d+.*$/s, ''),
    }];
  }
}, { delay: 300 });

function languageExtension(path) {
  const format = dataFormat({ path });
  if (format === 'yaml') return [yaml(), yamlLinter, lintGutter()];
  if (format === 'json') return [json(), jsonLinter, lintGutter()];
  return markdown({ base: markdownLanguage, codeLanguages: languages });
}

function createState(doc, path = null) {
  return EditorState.create({
    doc,
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      keymap.of([...formattingKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      languageCompartment.of(languageExtension(path)),
      syntaxHighlighting(highlightStyle),
      editorTheme,
      wrapCompartment.of(wrapExtension()),
      EditorView.updateListener.of(onEditorUpdate),
    ],
  });
}

const view = new EditorView({ state: createState(''), parent: els.editorPane });

function onEditorUpdate(update) {
  if (!active || update.view !== view) return;
  active.state = update.state;
  if (update.docChanged) {
    const wasDirty = active.dirty;
    active.dirty = !update.state.doc.eq(active.saved);
    if (wasDirty !== active.dirty) {
      renderTabs();
      updateTitle();
    }
    // Adding or removing the openapi/asyncapi key turns the preview on or off.
    if (dataFormat(active)) {
      const kind = apiKind(active);
      if (kind !== active.apiKind) {
        active.apiKind = kind;
        applyViewMode();
      }
    }
    schedulePreview();
  }
  if (update.docChanged || update.selectionSet) updateStatus();
}

// Toggle a symmetric inline marker (**, _, `) around each selection.
function toggleMark(mark) {
  if (dataFormat(active)) return true;
  const { state } = view;
  const len = mark.length;
  view.dispatch(state.changeByRange((range) => {
    const before = state.sliceDoc(range.from - len, range.from);
    const after = state.sliceDoc(range.to, range.to + len);
    if (before === mark && after === mark) {
      return {
        changes: [{ from: range.from - len, to: range.from }, { from: range.to, to: range.to + len }],
        range: EditorSelection.range(range.from - len, range.to - len),
      };
    }
    return {
      changes: [{ from: range.from, insert: mark }, { from: range.to, insert: mark }],
      range: EditorSelection.range(range.from + len, range.to + len),
    };
  }), { scrollIntoView: true, userEvent: 'input' });
  view.focus();
  return true;
}

function insertLink() {
  if (dataFormat(active)) return true;
  const { state } = view;
  view.dispatch(state.changeByRange((range) => {
    const text = state.sliceDoc(range.from, range.to) || 'texte';
    const insert = `[${text}](url)`;
    const urlStart = range.from + text.length + 3;
    return {
      changes: { from: range.from, to: range.to, insert },
      range: EditorSelection.range(urlStart, urlStart + 3),
    };
  }), { scrollIntoView: true, userEvent: 'input' });
  view.focus();
  return true;
}

// ---------------------------------------------------------------- preview

const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let slugCounts = new Map();
function slugify(text) {
  const base = text.toLowerCase().trim()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
  const n = slugCounts.get(base) || 0;
  slugCounts.set(base, n + 1);
  return n ? `${base}-${n}` : base;
}

marked.use({
  gfm: true,
  renderer: {
    code({ text, lang }) {
      const language = (lang || '').trim().split(/\s+/)[0];
      const html = language && hljs.getLanguage(language)
        ? hljs.highlight(text, { language, ignoreIllegals: true }).value
        : escapeHtml(text);
      const cls = language ? ` language-${escapeHtml(language)}` : '';
      return `<pre><code class="hljs${cls}">${html}</code></pre>\n`;
    },
    heading({ tokens, depth, text }) {
      return `<h${depth} id="${escapeHtml(slugify(text))}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
  },
});

const dirname = (p) => p.slice(0, p.lastIndexOf('/')) || '/';
const fileUrl = (p) => `file://${p.split('/').map(encodeURIComponent).join('/')}`;
const hasScheme = (s) => /^[a-z][a-z0-9+.-]*:/i.test(s);

function baseUrl() {
  return active && active.path ? `${fileUrl(dirname(active.path))}/` : null;
}

let previewTimer = null;
function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreview, active?.apiKind ? 400 : 120);
}

function renderPreview() {
  clearTimeout(previewTimer);
  if (!active || effectiveViewMode() === 'editor') return;
  const kind = apiKind(active);
  els.preview.hidden = !!kind;
  els.apiPreview.hidden = !kind;
  if (kind) {
    const source = active.state.doc.toString();
    // Invalid JSON mid-edit: leave the last valid rendering in place.
    if (dataFormat(active) === 'json' && parseJson(source) === undefined) return;
    showApiPreview(kind, source);
    return;
  }
  slugCounts = new Map();
  const html = marked.parse(active.state.doc.toString());
  const fragment = DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true });
  const base = baseUrl();
  if (base) {
    for (const img of fragment.querySelectorAll('img[src]')) {
      const src = img.getAttribute('src');
      if (!hasScheme(src)) img.src = new URL(src, base).href;
    }
  }
  els.preview.replaceChildren(fragment);
}

els.preview.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute('href');
  if (href.startsWith('#')) {
    const target = els.preview.querySelector(`[id="${CSS.escape(decodeURIComponent(href.slice(1)))}"]`);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (hasScheme(href)) {
    api.openExternal(href);
  } else if (baseUrl()) {
    const target = decodeURIComponent(new URL(href, baseUrl()).pathname);
    if (/\.(md|markdown|mdown|mkd|mdx|txt)$/i.test(target)) openPaths([target]);
    else api.openPath(target);
  }
});

// API documents are rendered in a sandboxed frame (api-preview.html) with its
// own CSP, so that 'unsafe-eval' never applies to this page.
let apiFrameReady = false;
let apiPending = null;

function showApiPreview(kind, source) {
  apiPending = { kind, source };
  if (!els.apiPreview.getAttribute('src')) els.apiPreview.src = 'app://preview/api-preview.html';
  if (apiFrameReady) flushApiPreview();
}

function flushApiPreview() {
  els.apiPreview.contentWindow.postMessage(apiPending, '*');
  apiPending = null;
}

window.addEventListener('message', (e) => {
  if (e.source !== els.apiPreview.contentWindow || !e.data) return;
  if (e.data.type === 'ready') {
    apiFrameReady = true;
    if (apiPending) flushApiPreview();
  } else if (e.data.type === 'open' && typeof e.data.href === 'string') {
    api.openExternal(e.data.href);
  }
});

// Editor -> preview proportional scroll sync in split mode.
view.scrollDOM.addEventListener('scroll', () => {
  if (effectiveViewMode() !== 'split') return;
  const src = view.scrollDOM;
  const max = src.scrollHeight - src.clientHeight;
  const ratio = max > 0 ? src.scrollTop / max : 0;
  const dst = els.previewPane;
  dst.scrollTop = ratio * (dst.scrollHeight - dst.clientHeight);
});

// ---------------------------------------------------------------- tabs

const basename = (p) => p.slice(p.lastIndexOf('/') + 1);

function createTab({ path = null, content = '', mtime = null } = {}) {
  const state = createState(content, path);
  const tab = {
    id: ++tabSeq,
    path,
    mtime,
    name: path ? basename(path) : `Sans titre ${++untitledSeq}`,
    state,
    saved: state.doc,
    dirty: false,
    scrollTop: 0,
  };
  tabs.push(tab);
  return tab;
}

function isPristineUntitled(tab) {
  return tab && !tab.path && !tab.dirty && tab.state.doc.length === 0;
}

function activate(tab) {
  if (active && active !== tab) active.scrollTop = view.scrollDOM.scrollTop;
  active = tab;
  els.workspace.hidden = !tab;
  els.empty.hidden = !!tab;
  if (tab) {
    view.setState(tab.state);
    tab.apiKind = apiKind(tab); // known kind, kept while the JSON is invalid
    view.dispatch({ effects: wrapCompartment.reconfigure(wrapExtension()) });
    requestAnimationFrame(() => (view.scrollDOM.scrollTop = tab.scrollTop));
    applyViewMode();
    view.focus();
  }
  renderTabs();
  updateTitle();
  updateStatus();
}

// Every change to the set of open paths ends in renderTabs(): sync the watchers there.
let watchedKey = '';
function syncWatchedFiles() {
  const paths = [...new Set(tabs.filter((tab) => tab.path).map((tab) => tab.path))];
  const key = paths.join('\n');
  if (key === watchedKey) return;
  watchedKey = key;
  api.watchFiles(paths);
}

function renderTabs() {
  syncWatchedFiles();
  markExplorerFiles();
  els.tabs.replaceChildren(...tabs.map((tab) => {
    const el = document.createElement('div');
    el.className = 'tab';
    el.role = 'tab';
    el.title = tab.path || tab.name;
    el.classList.toggle('active', tab === active);
    el.classList.toggle('dirty', tab.dirty);
    el.setAttribute('aria-selected', tab === active);

    const label = document.createElement('span');
    label.className = 'tab-label';
    label.textContent = tab.name;

    const close = document.createElement('button');
    close.className = 'tab-close';
    close.title = 'Fermer (Ctrl+W)';
    close.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(tab);
    });

    el.append(label, close);
    el.addEventListener('mousedown', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        closeTab(tab);
      } else if (e.button === 0 && tab !== active) {
        activate(tab);
      }
    });
    return el;
  }));
  const activeEl = els.tabs.querySelector('.tab.active');
  if (activeEl) activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function updateTitle() {
  document.title = active
    ? `${active.dirty ? '● ' : ''}${active.name} — Markdown Editor`
    : 'Markdown Editor';
}

function updateStatus() {
  if (!active) {
    els.statusPath.textContent = els.statusPos.textContent = els.statusWords.textContent = '';
    return;
  }
  const { state } = active;
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  const text = state.doc.toString();
  const words = (text.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
  els.statusPath.textContent = active.path || 'Non enregistré';
  els.statusPos.textContent = `Ln ${line.number}, Col ${head - line.from + 1}`;
  els.statusWords.textContent = `${words} mots · ${text.length} caractères`;
}

function newTab() {
  activate(createTab());
}

async function openPaths(paths, { activateLast = true } = {}) {
  let last = null;
  for (const p of paths) {
    const existing = tabs.find((tab) => tab.path === p);
    if (existing) {
      last = existing;
      continue;
    }
    try {
      const doc = await api.readFile(p);
      const replace = isPristineUntitled(active) ? active : null;
      last = createTab(doc);
      if (replace) {
        tabs.splice(tabs.indexOf(last), 1);
        tabs.splice(tabs.indexOf(replace), 1, last);
      }
    } catch (err) {
      api.showError(`Impossible d'ouvrir ${p}`, String(err.message || err));
    }
  }
  if (last && activateLast) activate(last);
  return last;
}

async function openDialog() {
  const paths = await api.openDialog();
  if (paths.length) await openPaths(paths);
}

async function writeTab(tab) {
  const content = tab.state.doc.toString();
  try {
    tab.mtime = await api.writeFile(tab.path, content);
  } catch (err) {
    api.showError(`Impossible d'enregistrer ${tab.path}`, String(err.message || err));
    return false;
  }
  tab.saved = tab.state.doc;
  tab.dirty = false;
  renderTabs();
  updateTitle();
  updateStatus();
  return true;
}

async function saveAs(tab) {
  const target = await api.saveAsDialog(tab.path || `${tab.name}.md`);
  if (!target) return false;
  const other = tabs.find((x) => x !== tab && x.path === target);
  if (other) removeTab(other);
  tab.path = target;
  tab.name = basename(target);
  const effects = languageCompartment.reconfigure(languageExtension(target));
  if (tab === active) view.dispatch({ effects });
  else tab.state = tab.state.update({ effects }).state;
  const ok = await writeTab(tab);
  // The extension may have changed (preview on/off) and so may relative image paths.
  if (ok && tab === active) applyViewMode();
  return ok;
}

const save = (tab) => (tab.path ? writeTab(tab) : saveAs(tab));

async function saveAll() {
  for (const tab of tabs) if (tab.dirty && !(await save(tab))) return false;
  return true;
}

// Returns false when the user cancelled.
async function confirmDiscard(tab) {
  if (!tab.dirty) return true;
  if (tab !== active) activate(tab);
  const choice = await api.confirmUnsaved(tab.name);
  if (choice === 0) return save(tab);
  return choice === 1;
}

function removeTab(tab) {
  const index = tabs.indexOf(tab);
  tabs.splice(index, 1);
  if (tab === active) {
    active = null;
    activate(tabs[Math.min(index, tabs.length - 1)] || null);
  } else {
    renderTabs();
  }
}

async function closeTab(tab) {
  if (tab && (await confirmDiscard(tab))) removeTab(tab);
}

function cycleTab(step) {
  if (tabs.length < 2) return;
  const i = tabs.indexOf(active);
  activate(tabs[(i + step + tabs.length) % tabs.length]);
}

// Reload tabs whose file changed on disk while the window was in the background.
let checkingDisk = false;
async function checkExternalChanges() {
  const onDisk = tabs.filter((tab) => tab.path);
  if (checkingDisk || !onDisk.length) return;
  checkingDisk = true;
  try {
    const mtimes = await api.mtimes(onDisk.map((tab) => tab.path));
    for (const [i, tab] of onDisk.entries()) {
      const mtime = mtimes[i];
      if (mtime === null || mtime === tab.mtime || !tabs.includes(tab)) continue;
      tab.mtime = mtime;
      if (tab.dirty && !(await api.confirm(
        `« ${tab.name} » a été modifié sur le disque.`,
        'Recharger le fichier et perdre vos modifications non enregistrées ?',
      ))) continue;
      const doc = await api.readFile(tab.path);
      tab.mtime = doc.mtime;
      tab.state = createState(doc.content, tab.path);
      tab.saved = tab.state.doc;
      tab.dirty = false;
      if (tab === active) {
        const scrollTop = view.scrollDOM.scrollTop;
        tab.scrollTop = scrollTop;
        activate(tab);
      }
    }
    renderTabs();
    updateTitle();
  } finally {
    checkingDisk = false;
  }
}

// ---------------------------------------------------------------- settings / themes / view

function applyTheme(id) {
  const all = [...themes.builtin, ...themes.custom];
  const theme = all.some((x) => x.id === id) ? id : 'light';
  document.documentElement.dataset.theme = theme;
  if (theme !== settings.theme) updateSettings({ theme });
}

function injectCustomThemes() {
  els.customThemes.textContent = themes.custom.map((x) => x.css).join('\n');
}

function applyFontSize() {
  document.documentElement.style.setProperty('--font-size', `${settings.fontSize}px`);
  view.requestMeasure();
}

// The view mode actually shown: plain YAML/JSON tabs (not OpenAPI/AsyncAPI)
// are always editor-only, without changing the user's setting.
const hasNoPreview = (tab) => !!dataFormat(tab) && !apiKind(tab);
const effectiveViewMode = () => (hasNoPreview(active) ? 'editor' : settings.viewMode);

function applyViewMode() {
  const mode = effectiveViewMode();
  els.workspace.className = `mode-${mode}`;
  for (const btn of document.querySelectorAll('#view-switch button')) {
    btn.classList.toggle('active', btn.dataset.mode === mode);
    btn.disabled = hasNoPreview(active);
  }
  if (mode !== 'editor') renderPreview();
  if (mode !== 'preview' && active) view.focus();
  view.requestMeasure();
}

function applySplitRatio() {
  els.editorPane.style.flexBasis = `${settings.splitRatio * 100}%`;
}

function updateSettings(partial) {
  Object.assign(settings, partial);
  api.setSettings(partial);
}

function setViewMode(mode) {
  updateSettings({ viewMode: mode });
  applyViewMode();
}

function setFontSize(size) {
  updateSettings({ fontSize: Math.max(9, Math.min(32, size)) });
  applyFontSize();
}

for (const btn of document.querySelectorAll('#view-switch button')) {
  btn.addEventListener('click', () => setViewMode(btn.dataset.mode));
}

els.splitter.addEventListener('mousedown', (e) => {
  e.preventDefault();
  const rect = els.workspace.getBoundingClientRect();
  document.body.classList.add('resizing');
  const move = (ev) => {
    settings.splitRatio = Math.max(0.15, Math.min(0.85, (ev.clientX - rect.left) / rect.width));
    applySplitRatio();
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    document.body.classList.remove('resizing');
    updateSettings({ splitRatio: settings.splitRatio });
    view.requestMeasure();
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
});

// ---------------------------------------------------------------- explorer

// Children of each listed directory, by path. Only the root and expanded
// directories are listed and watched.
const dirEntries = new Map();
let expanded = new Set();

const rootName = (p) => basename(p) || p;

async function loadDir(dir) {
  try {
    dirEntries.set(dir, await api.listDir(dir));
  } catch {
    dirEntries.delete(dir);
    expanded.delete(dir);
  }
}

function syncWatchedDirs() {
  const root = settings.explorerRoot;
  api.watchDirs(root ? [root, ...[...expanded].filter((d) => dirEntries.has(d))] : []);
}

function treeItem(entry, depth) {
  const el = document.createElement('div');
  el.className = entry.dir ? 'tree-item dir' : 'tree-item file';
  el.role = 'treeitem';
  el.dataset.path = entry.path;
  el.title = entry.path;
  el.style.paddingLeft = `${8 + depth * 14}px`;
  if (entry.dir) {
    el.classList.toggle('expanded', expanded.has(entry.path));
    el.setAttribute('aria-expanded', expanded.has(entry.path));
  }
  const twisty = document.createElement('span');
  twisty.className = 'tree-twisty';
  const label = document.createElement('span');
  label.className = 'tree-label';
  label.textContent = entry.name;
  el.append(twisty, label);
  return el;
}

function renderExplorer() {
  const root = settings.explorerRoot;
  els.explorer.hidden = !settings.explorerVisible;
  els.explorerSplitter.hidden = !settings.explorerVisible;
  els.explorer.style.width = `${settings.explorerWidth}px`;
  els.explorerTitle.textContent = root ? rootName(root) : 'Explorateur';
  els.explorerTitle.title = root || '';
  const rootListed = root && dirEntries.has(root);
  els.explorerEmpty.hidden = !!rootListed;
  const items = [];
  const walk = (dir, depth) => {
    for (const entry of dirEntries.get(dir) || []) {
      items.push(treeItem(entry, depth));
      if (entry.dir && expanded.has(entry.path)) walk(entry.path, depth + 1);
    }
  };
  if (rootListed) walk(root, 0);
  els.explorerTree.replaceChildren(...items);
  markExplorerFiles();
}

// Highlight the active file and mark the ones open in a tab.
function markExplorerFiles() {
  const open = new Set(tabs.map((tab) => tab.path));
  for (const el of els.explorerTree.querySelectorAll('.tree-item.file')) {
    el.classList.toggle('active', !!active && el.dataset.path === active.path);
    el.classList.toggle('open-file', open.has(el.dataset.path));
  }
}

async function setExplorerRoot(root) {
  dirEntries.clear();
  expanded = new Set();
  updateSettings({ explorerRoot: root, explorerExpanded: [], explorerVisible: true });
  await loadDir(root);
  renderExplorer();
  syncWatchedDirs();
}

async function openFolder() {
  const root = await api.openFolderDialog(settings.explorerRoot);
  if (root) await setExplorerRoot(root);
}

async function toggleDir(dir) {
  if (expanded.has(dir)) {
    expanded.delete(dir);
  } else {
    expanded.add(dir);
    await loadDir(dir);
  }
  updateSettings({ explorerExpanded: [...expanded] });
  renderExplorer();
  syncWatchedDirs();
}

async function onDirChanged(dir) {
  if (!dirEntries.has(dir)) return;
  await loadDir(dir);
  if (dir === settings.explorerRoot && !dirEntries.has(dir)) expanded.clear();
  // Forget expanded directories that are no longer reachable.
  for (const d of [...expanded]) {
    const parent = d.slice(0, d.lastIndexOf('/')) || '/';
    if (!(dirEntries.get(parent) || []).some((e) => e.path === d)) {
      expanded.delete(d);
      dirEntries.delete(d);
    }
  }
  updateSettings({ explorerExpanded: [...expanded] });
  renderExplorer();
  syncWatchedDirs();
}

function toggleExplorer() {
  updateSettings({ explorerVisible: !settings.explorerVisible });
  renderExplorer();
  view.requestMeasure();
}

async function initExplorer() {
  const root = settings.explorerRoot;
  if (!root) return renderExplorer();
  await loadDir(root);
  // Parents before children, so a vanished parent drops its descendants.
  const saved = [...(settings.explorerExpanded || [])].sort((a, b) => a.length - b.length);
  for (const dir of saved) {
    const parent = dir.slice(0, dir.lastIndexOf('/')) || '/';
    if (!(dirEntries.get(parent) || []).some((e) => e.path === dir && e.dir)) continue;
    expanded.add(dir);
    await loadDir(dir);
  }
  renderExplorer();
  syncWatchedDirs();
}

els.explorerTree.addEventListener('click', (e) => {
  const el = e.target.closest('.tree-item');
  if (!el) return;
  if (el.classList.contains('dir')) toggleDir(el.dataset.path);
  else openPaths([el.dataset.path]);
});
$('#explorer-open').addEventListener('click', openFolder);
$('#explorer-empty-open').addEventListener('click', openFolder);

els.explorerSplitter.addEventListener('mousedown', (e) => {
  e.preventDefault();
  const left = els.explorer.getBoundingClientRect().left;
  document.body.classList.add('resizing');
  const move = (ev) => {
    settings.explorerWidth = Math.round(Math.max(150, Math.min(600, ev.clientX - left)));
    els.explorer.style.width = `${settings.explorerWidth}px`;
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    document.body.classList.remove('resizing');
    updateSettings({ explorerWidth: settings.explorerWidth });
    view.requestMeasure();
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
});

// ---------------------------------------------------------------- commands

const commands = {
  new: newTab,
  open: openDialog,
  openFolder,
  toggleExplorer,
  save: () => active && save(active),
  saveAs: () => active && saveAs(active),
  saveAll,
  closeTab: () => closeTab(active),
  undo: () => active && undo(view),
  redo: () => active && redo(view),
  find: () => {
    if (!active) return;
    if (effectiveViewMode() === 'preview') setViewMode('split');
    openSearchPanel(view);
  },
  bold: () => active && toggleMark('**'),
  italic: () => active && toggleMark('*'),
  code: () => active && toggleMark('`'),
  link: () => active && insertLink(),
  'view:editor': () => setViewMode('editor'),
  'view:split': () => setViewMode('split'),
  'view:preview': () => setViewMode('preview'),
  wrap: () => {
    updateSettings({ wrap: !settings.wrap });
    view.dispatch({ effects: wrapCompartment.reconfigure(wrapExtension()) });
  },
  fontInc: () => setFontSize(settings.fontSize + 1),
  fontDec: () => setFontSize(settings.fontSize - 1),
  fontReset: () => setFontSize(DEFAULT_FONT_SIZE),
  nextTab: () => cycleTab(1),
  prevTab: () => cycleTab(-1),
  reloadThemes: async () => {
    themes.custom = await api.listThemes();
    injectCustomThemes();
    applyTheme(settings.theme);
  },
};

// App-wide shortcuts. Menu items only display them (registerAccelerator: false);
// editing shortcuts (undo, find, bold…) are handled by the CodeMirror keymaps.
const SHORTCUTS = {
  'ctrl+n': 'new',
  'ctrl+o': 'open',
  'ctrl+shift+o': 'openFolder',
  'ctrl+shift+e': 'toggleExplorer',
  'ctrl+s': 'save',
  'ctrl+shift+s': 'saveAs',
  'ctrl+alt+s': 'saveAll',
  'ctrl+w': 'closeTab',
  'ctrl+1': 'view:editor',
  'ctrl+2': 'view:split',
  'ctrl+3': 'view:preview',
  'alt+z': 'wrap',
  'ctrl+=': 'fontInc',
  'ctrl++': 'fontInc',
  'ctrl+-': 'fontDec',
  'ctrl+0': 'fontReset',
  'ctrl+tab': 'nextTab',
  'ctrl+shift+tab': 'prevTab',
};

function shortcutOf(e) {
  let key = e.key.toLowerCase();
  if (/^Digit\d$/.test(e.code)) key = e.code.slice(5); // layout-independent (AZERTY)
  else if (e.code === 'NumpadAdd') key = '+';
  else if (e.code === 'NumpadSubtract') key = '-';
  return [e.ctrlKey || e.metaKey ? 'ctrl' : '', e.shiftKey ? 'shift' : '', e.altKey ? 'alt' : '', key]
    .filter(Boolean).join('+');
}

window.addEventListener('keydown', (e) => {
  let action = SHORTCUTS[shortcutOf(e)];
  // Shift is needed to type "+" on many layouts.
  if (!action && (e.ctrlKey || e.metaKey) && e.key === '+') action = 'fontInc';
  if (!action) return;
  e.preventDefault();
  e.stopPropagation();
  commands[action]();
}, true);

api.on('menu', (action) => {
  if (action.startsWith('theme:')) applyTheme(action.slice(6));
  else if (commands[action]) commands[action]();
});

api.on('open-paths', (paths) => openPaths(paths));

api.on('app:request-close', async () => {
  for (const tab of [...tabs]) {
    if (!(await confirmDiscard(tab))) return;
  }
  const withPath = tabs.filter((tab) => tab.path);
  await api.setSettings({
    session: {
      files: withPath.map((tab) => tab.path),
      active: Math.max(0, withPath.indexOf(active)),
    },
  });
  api.closeReady();
});

$('#new-tab').addEventListener('click', newTab);
$('#empty-new').addEventListener('click', newTab);
$('#empty-open').addEventListener('click', openDialog);
els.tabs.addEventListener('dblclick', (e) => {
  if (e.target === els.tabs) newTab();
});
els.tabs.addEventListener('wheel', (e) => {
  if (e.deltaY) {
    e.preventDefault();
    els.tabs.scrollLeft += e.deltaY;
  }
}, { passive: false });

// Drag & drop files from the file manager.
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
  if (paths.length) openPaths(paths);
});

window.addEventListener('focus', checkExternalChanges);
api.on('file:changed', checkExternalChanges);
api.on('dir:changed', onDirChanged);

// ---------------------------------------------------------------- boot

(async () => {
  const init = await api.init();
  settings = init.settings;
  themes = init.themes;
  injectCustomThemes();
  applyTheme(settings.theme);
  applyFontSize();
  applySplitRatio();
  applyViewMode();
  view.dispatch({ effects: wrapCompartment.reconfigure(wrapExtension()) });
  await initExplorer();

  const session = settings.session || { files: [], active: 0 };
  const restored = [];
  for (const p of session.files) {
    try {
      restored.push(createTab(await api.readFile(p)));
    } catch {
      // File moved or deleted since last session: skip it.
    }
  }
  let toActivate = restored[Math.min(session.active, restored.length - 1)] || null;
  if (init.argvFiles.length) {
    toActivate = (await openPaths(init.argvFiles, { activateLast: false })) || toActivate;
  }
  activate(toActivate || (tabs.length ? tabs[0] : createTab()));
})();
