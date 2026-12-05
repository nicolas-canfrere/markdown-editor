// Runs inside the sandboxed API preview frame (api-preview.html). It has an
// opaque origin and no access to window.api: the parent sends the document
// with postMessage, and external links are handed back to the parent.

const root = document.getElementById('root');
const libs = {};
const styles = {};
let shown = null;
let swagger = null;
let latest = null;
let rendering = false;

function load(kind) {
  if (!libs[kind]) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `dist/api-preview/${kind}.css`;
    document.head.append(link);
    styles[kind] = link;
    libs[kind] = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `dist/api-preview/${kind}.js`;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`Impossible de charger le rendu ${kind}`));
      document.head.append(script);
    });
  }
  return libs[kind];
}

function show(kind) {
  if (shown === kind) return;
  shown = kind;
  swagger = null;
  root.replaceChildren();
  for (const [k, link] of Object.entries(styles)) link.disabled = k !== kind;
}

function renderOpenApi(source) {
  if (!swagger) {
    const el = document.createElement('div');
    root.append(el);
    swagger = window.SwaggerUIBundle({
      domNode: el,
      validatorUrl: 'none',
      supportedSubmitMethods: [], // no "Try it out": the frame has no network access
      deepLinking: false,
    });
  }
  swagger.specActions.updateSpec(source);
}

function renderAsyncApi(source) {
  const el = document.createElement('div');
  root.replaceChildren(el);
  window.AsyncApiStandalone.render({ schema: source, config: { show: { sidebar: false } } }, el);
}

// Render only the most recent document; updates arriving mid-render are coalesced.
async function flush() {
  if (rendering) return;
  rendering = true;
  try {
    while (latest) {
      const { kind, source } = latest;
      latest = null;
      try {
        await load(kind);
        show(kind);
        if (kind === 'openapi') renderOpenApi(source);
        else renderAsyncApi(source);
      } catch (err) {
        shown = null;
        root.textContent = String(err.message || err);
      }
    }
  } finally {
    rendering = false;
  }
}

window.addEventListener('message', (e) => {
  if (e.source !== window.parent || !e.data || typeof e.data.source !== 'string') return;
  if (e.data.kind !== 'openapi' && e.data.kind !== 'asyncapi') return;
  latest = e.data;
  flush();
});

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a) return;
  const href = a.getAttribute('href');
  if (href.startsWith('#')) return;
  e.preventDefault();
  if (/^(https?|mailto):/i.test(href)) window.parent.postMessage({ type: 'open', href }, '*');
}, true);

window.parent.postMessage({ type: 'ready' }, '*');
