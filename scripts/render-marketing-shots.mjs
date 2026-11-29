#!/usr/bin/env node
// Renders the landing-page marketing screenshots from the real popup and AI paste overlay code, fed with demo data.
//
//   node scripts/render-marketing-shots.mjs <output-dir>
//
// Needs Playwright (not a dependency of this repo). Point PLAYWRIGHT_MODULE at an installed `playwright` or
// `playwright-core` package directory if it is not resolvable from here. Writes popup.png, popup-activity.png and
// paste-warning.png at 3x device scale, cropped to content, dark theme. The clock is frozen at DEMO_NOW so the
// relative dates (due dates, "this week") read sensibly.
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = resolve(process.argv[2] ?? join(ROOT, 'marketing-shots'));
const SCALE = 3;
const POPUP_WIDTH = 356;
const OVERLAY_SIZE = { width: 730, height: 470 };
const DEMO_NOW = new Date('2026-11-28T10:30:00Z');
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

const at = (iso) => `${iso}Z`;
const DEMO = {
  info: {
    connected: true, tenantName: 'Acme Corp', needsReauth: false, tenantOrigin: 'https://acme.ransomleak.com', locale: 'en',
    extra: { downloads: 'off', aiPaste: 'off' },
    reminders: { allowed: false },
    todo: {
      total: 3,
      items: [
        { kind: 'campaign', id: '11111111-1111-4111-8111-111111111111', title: 'Phishing Fundamentals', dueAt: '2026-11-21', overdue: true, path: '/app/campaigns/1' },
        { kind: 'campaign', id: '22222222-2222-4222-8222-222222222222', title: 'Password Hygiene', dueAt: '2026-12-04', overdue: false, path: '/app/campaigns/2' },
        { kind: 'learning_path', id: '33333333-3333-4333-8333-333333333333', title: 'Deepfake Awareness Drill', dueAt: '2026-12-11', overdue: false, path: '/app/learning-paths/3' },
      ],
    },
  },
  signals: {
    capped: false,
    aiAttribution: true,
    device: { lastSeenAt: at('2026-11-28T09:12:00'), extVersion: VERSION },
    recommendation: {
      exerciseId: '44444444-4444-4444-8444-444444444444', title: 'Spot the fake login page',
      createdAt: at('2026-11-27T16:05:00'),
    },
    signals: [
      { key: 'browser.lookalike', label: 'Look-alike site', occurredAt: at('2026-11-27T15:58:00'), source: 'extension', domain: 'micros0ft-login.com', action: 'went_back' },
      { key: 'browser.consent', label: 'Risky app permissions', occurredAt: at('2026-11-25T11:20:00'), source: 'extension', domain: 'login.microsoftonline.com', action: 'went_back' },
      { key: 'browser.new_domain', label: 'New domain', occurredAt: at('2026-11-23T09:41:00'), source: 'extension', domain: 'invoice-portal-secure.net', action: 'proceeded' },
    ],
    blockRequests: [],
    siteReports: [
      { domain: 'docusign-review.app', status: 'confirmed', createdAt: at('2026-11-20T10:00:00') },
      { domain: 'acme-payroll-update.com', status: 'pending', createdAt: at('2026-11-26T14:00:00') },
    ],
  },
  ai: { ok: true, data: { tools: [{ name: 'ChatGPT', days: 12 }, { name: 'Claude', days: 5 }] } },
};

// Entry modules that import the real source and expose a render hook.
const POPUP_ENTRY = `
import { run } from ${JSON.stringify(join(ROOT, 'src/popup/popup.ts'))};
window.__render = (demo, prefs) => run(document, {
  send: async (m) => m.type === 'popup-info' ? demo.info : m.type === 'me-signals' ? { ok: true, data: demo.signals } : m.type === 'me-ai-usage' ? demo.ai : undefined,
  readReported: async () => [],
  activeTabUrl: async () => 'https://intranet.acme.example/',
  permissions: { contains: async () => true, request: async () => true },
  prefs: { get: async (k) => prefs[k], set: async () => {} },
});`;
const OVERLAY_ENTRY = `
import { showOverlay } from ${JSON.stringify(join(ROOT, 'src/content/aipaste/index.ts'))};
import { pasteText } from ${JSON.stringify(join(ROOT, 'src/content/aipaste/i18n.ts'))};
window.__render = () => showOverlay(document, pasteText('secret', false, 'en', 'ChatGPT'), false, 'en', () => {}, () => {});`;

async function bundle(dir, name, code) {
  const entry = join(dir, `${name}.ts`);
  writeFileSync(entry, code);
  const out = await build({
    configFile: false, logLevel: 'warn', root: ROOT,
    build: { write: false, minify: false, lib: { entry, formats: ['iife'], name: `rl_${name}`, fileName: () => `${name}.js` } },
  });
  return (Array.isArray(out) ? out[0] : out).output[0].code;
}

const BACKDROP = `<style>
  html, body { margin: 0; height: 100%; background: #111413; font-family: system-ui, -apple-system, sans-serif; }
  .app { padding: 44px 40px; }
  .app h1 { margin: 0 0 28px; font-size: 19px; font-weight: 650; color: #4a504d; }
  .box { height: 150px; border-radius: 20px; background: #1a1d1c; padding: 16px 18px; box-sizing: border-box;
         font: 16px ui-monospace, SFMono-Regular, Menlo, monospace; color: #3f4542; }
</style><div class="app"><h1>AI assistant</h1><div class="box">Message AI assistant</div></div>`;

const page = (title, head, body, script) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}<script>${script}</script></body></html>`;

async function loadPlaywright() {
  const candidates = [process.env.PLAYWRIGHT_MODULE, 'playwright', 'playwright-core'].filter(Boolean);
  for (const c of candidates) {
    try {
      const spec = c.includes(sep) || c.startsWith('.') ? pathToFileURL(join(resolve(c), 'index.mjs')).href : c;
      const mod = await import(spec);
      return mod.chromium ?? mod.default.chromium;
    } catch { /* try next */ }
  }
  throw new Error('Playwright not found: set PLAYWRIGHT_MODULE to an installed playwright(-core) package directory.');
}

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), 'rl-shots-'));
  const files = {};
  try {
    files['/__shots/popup.js'] = await bundle(tmp, 'popup', POPUP_ENTRY);
    files['/__shots/overlay.js'] = await bundle(tmp, 'overlay', OVERLAY_ENTRY);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  files['/__shots/popup.html'] = page('RansomLeak', '<link rel="stylesheet" href="/src/popup/popup.css">', '', files['/__shots/popup.js']);
  files['/__shots/overlay.html'] = page('AI assistant', '', BACKDROP, files['/__shots/overlay.js']);

  // Serves the generated pages, plus repo files (popup.css and its bundled fonts) read-only.
  const TYPES = { '.css': 'text/css', '.woff2': 'font/woff2', '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };
  const server = createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const type = TYPES[extname(p)] ?? 'application/octet-stream';
    if (files[p]) return res.writeHead(200, { 'content-type': type }).end(files[p]);
    const f = resolve(ROOT, `.${p}`);
    if (!f.startsWith(join(ROOT, 'src') + sep)) return res.writeHead(404).end();
    try { res.writeHead(200, { 'content-type': type }).end(readFileSync(f)); } catch { res.writeHead(404).end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/__shots`;

  const chromium = await loadPlaywright();
  const browser = await chromium.launch();
  mkdirSync(OUT, { recursive: true });
  try {
    const ctx = await browser.newContext({
      viewport: { width: POPUP_WIDTH, height: 600 }, deviceScaleFactor: SCALE, colorScheme: 'dark', locale: 'en-US', timezoneId: 'UTC',
    });
    const box = async (pg, sel) => pg.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top + scrollY, bottom: r.bottom + scrollY }; });
    const shoot = async (pg, file, top, bottom) => {
      await pg.screenshot({ path: join(OUT, file), fullPage: true, clip: { x: 0, y: top, width: POPUP_WIDTH, height: bottom - top } });
    };
    const renderPopup = async (prefs) => {
      const pg = await ctx.newPage();
      await pg.clock.setFixedTime(DEMO_NOW);
      await pg.goto(`${base}/popup.html`);
      await pg.evaluate(([d, p]) => window.__render(d, p), [DEMO, prefs]);
      await pg.locator('.ai-tools').waitFor({ state: 'attached' });
      await pg.evaluate(() => document.fonts.ready);
      return pg;
    };

    // 1. Popup top: header, recommendation, To do (expanded), report button.
    let pg = await renderPopup({ popupTodoOpen: true, popupActivityOpen: false });
    const report = await box(pg, 'section.report');
    await shoot(pg, 'popup.png', 0, report.bottom + 16);
    await pg.close();

    // 2. Events expanded through the footer.
    pg = await renderPopup({ popupTodoOpen: false, popupActivityOpen: true });
    const act = await box(pg, 'section.activity');
    const foot = await box(pg, 'footer');
    await shoot(pg, 'popup-activity.png', Math.max(0, act.top - 6), foot.bottom + 12);
    await pg.close();

    // 3. AI paste overlay (warn mode, secret) over a neutral assistant backdrop.
    const octx = await browser.newContext({ viewport: OVERLAY_SIZE, deviceScaleFactor: SCALE, colorScheme: 'dark', locale: 'en-US' });
    const op = await octx.newPage();
    await op.goto(`${base}/overlay.html`);
    await op.evaluate(() => { window.__render(); return document.fonts.ready; });
    await op.waitForTimeout(400); // let the entry animation finish
    await op.screenshot({ path: join(OUT, 'paste-warning.png') });
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`Wrote popup.png, popup-activity.png, paste-warning.png to ${OUT}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
