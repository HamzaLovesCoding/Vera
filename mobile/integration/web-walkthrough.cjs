/**
 * Web smoke test: boots the EXPORTED web build (mobile/dist) in jsdom (a browser simulated in
 * Node, no real browser needed) against a RUNNING LOCAL backend, signs in as the seeded
 * synthetic patient and walks the main screens, printing what each screen says:
 * welcome, home + badge simulator, check-in (before rating, results, grounding, after rating),
 * journal, crisis screen, sharing, access history, quick log, double tap and triple tap; then it
 * signs out, registers a throwaway account (onboarding) and deletes it with "Delete all my data".
 *
 *   cd backend && .venv/bin/uvicorn app.main:app --port 8000
 *   cd mobile  && npm run export:web && npm run smoke:web
 *
 * Options (environment variables):
 *   SCENARIO=next_room_unclear   mock check-in scenario (GET /api/v1/ml/scenarios lists them)
 *   REFLECTION=reflection_risk   mock quick log scenario (the risk one opens the crisis screen)
 *
 * The check-in and quick log it saves are deleted again at the end, so the demo data stays as
 * seeded. Safe mode is on in the build and the backend runs SAFETY_DRY_RUN=true, so nothing is
 * texted or called. jsdom is not a real browser: layout, the camera and the mic are not tested.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const { JSDOM, VirtualConsole } = require('jsdom');

const DIST = path.resolve(__dirname, '..', 'dist');
const ROOT = (process.env.VERA_INTEGRATION_API || 'http://127.0.0.1:8000').replace(/\/+$/, '');
const API = `${ROOT}/api/v1`;
const PORT = Number(process.env.WEB_PORT || 8090);
const SCENARIO = process.env.SCENARIO || 'next_room_unclear';
const REFLECTION = process.env.REFLECTION || null;
// Public demo credentials of the SYNTHETIC seed account (backend/seed.py).
const EMAIL = process.env.VERA_DEMO_PATIENT || 'maya.demo@vera.example';
const PASSWORD = process.env.VERA_DEMO_PASSWORD || 'vera-demo-2026';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.ico': 'image/x-icon', '.png': 'image/png', '.json': 'application/json', '.ttf': 'font/ttf' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
process.on('unhandledRejection', (e) => errors.push(`unhandled rejection: ${String((e && e.message) || e).slice(0, 300)}`));

function serve() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let file = path.join(DIST, path.normalize(decodeURIComponent(url.pathname)));
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

async function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('No web build found. Run `npm run export:web` first.');
  const health = await (await fetch(`${ROOT}/healthz`)).json();
  if (health.status !== 'ok' || health.safety_dry_run !== true || health.ml_mode !== 'mock') {
    throw new Error('The backend must be healthy, with SAFETY_DRY_RUN=true and USE_MOCK_ML=true.');
  }
  const server = await serve();
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(`jsdom: ${e.message.split('\n')[0]}`));
  vc.on('error', (...a) => errors.push(`console.error: ${a.map(String).join(' ').slice(0, 300)}`));

  const dom = await JSDOM.fromURL(`http://localhost:${PORT}/`, {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(window) {
      // What jsdom lacks and a browser has.
      window.fetch = (input, init) => fetch(input, init);
      Object.assign(window, { Headers, Request, Response, TextEncoder, TextDecoder, WebAssembly, AbortController, AbortSignal });
      if (!window.crypto || !window.crypto.getRandomValues) Object.defineProperty(window, 'crypto', { value: webcrypto });
      window.matchMedia = (q) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } });
      window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
      window.scrollTo = () => {};
      window.HTMLElement.prototype.scrollIntoView = () => {};
      // Demo scenario picks (the same thing the hidden scenario picker saves).
      window.sessionStorage.setItem('vera.device.v1', JSON.stringify({ demoCheckinScenario: SCENARIO, demoReflectionScenario: REFLECTION }));
    },
  });
  const { window } = dom;
  const doc = window.document;
  const q = (id) => doc.querySelector(`[data-testid="${id}"]`);
  const text = (el) => {
    const parts = [];
    const walker = doc.createTreeWalker(el, window.NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const t = walker.currentNode.nodeValue.trim();
      if (t) parts.push(t);
    }
    return parts.join(' | ');
  };
  async function waitFor(id, ms = 30000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (q(id)) return q(id);
      await sleep(100);
    }
    throw new Error(`timed out waiting for "${id}"; the page says: ${text(doc.body).slice(0, 400)}`);
  }
  function click(id) {
    const el = q(id);
    if (!el) throw new Error(`no element "${id}"`);
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      const Ctor = type.startsWith('pointer') && window.PointerEvent ? window.PointerEvent : window.MouseEvent;
      el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, button: 0, buttons: type.endsWith('down') ? 1 : 0 }));
    }
  }
  function type(id, value) {
    let el = q(id);
    if (el && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') el = el.querySelector('input,textarea');
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new window.Event('input', { bubbles: true }));
  }
  const show = (label, id) => console.log(`\n=== ${label} ===\n${text(q(id)).slice(0, 1200)}`);
  const home = async () => {
    await waitFor('home-screen');
    await sleep(300);
  };

  let token = null;
  let before = null;
  let throwaway = null;
  try {
    await waitFor('welcome-screen');
    show('Welcome (signed out)', 'welcome-screen');
    click('go-sign-in');
    await waitFor('sign-in-screen');
    type('sign-in-email', EMAIL);
    type('sign-in-password', PASSWORD);
    click('sign-in-submit');
    await waitFor('home-screen', 60000);
    token = JSON.parse(window.sessionStorage.getItem('vera.session.v1')).token;
    before = await snapshot(token);
    await sleep(500);
    show('Home with the badge simulator', 'home-screen');

    click('sim-single');
    await waitFor('checkin-before');
    show('Check-in: before', 'checkin-before');
    click('distress-before-4');
    await sleep(200);
    click('checkin-continue');
    await waitFor('checkin-results', 60000);
    await sleep(300);
    show(`Check-in results (scenario ${SCENARIO})`, 'checkin-results');
    click('start-grounding');
    await waitFor('grounding');
    show('Grounding, step 1 of 5', 'grounding');
    for (let i = 0; i < 5 && q('grounding-next'); i += 1) {
      click('grounding-next');
      await sleep(250);
    }
    await waitFor('checkin-after');
    click('distress-after-2');
    await sleep(200);
    click('checkin-finish');
    await waitFor('checkin-done');
    show('Check-in: done', 'checkin-done');
    click('checkin-home');
    await home();

    click('home-journal');
    await waitFor('journal-screen');
    await sleep(1500);
    show('Journal', 'journal-screen');
    window.history.back();
    await home();

    click('home-crisis');
    await waitFor('crisis-screen');
    show('Crisis screen', 'crisis-screen');
    click('crisis-back');
    await home();

    click('home-sharing');
    await waitFor('sharing-screen');
    await sleep(1000);
    show('Sharing', 'sharing-screen');
    click('open-audit');
    await waitFor('audit-screen');
    await sleep(1000);
    show('Access history', 'audit-screen');
    window.history.back();
    await waitFor('sharing-screen');
    window.history.back();
    await home();

    click('sim-long');
    await waitFor('quicklog-intro');
    show('Quick log', 'quicklog-intro');
    click('quicklog-record');
    await waitFor('quicklog-review', 30000);
    await sleep(300);
    click('quicklog-before-3');
    click('quicklog-after-2');
    await sleep(200);
    show('Quick log: review', 'quicklog-review');
    click('quicklog-continue');
    await waitFor('quicklog-sorted', 30000);
    await sleep(500);
    show('Quick log: sorted', 'quicklog-sorted');
    if (q('crisis-screen')) {
      console.log('\n(The risk flag opened the crisis screen on top of the quick log.)');
      click('crisis-back');
      await sleep(500);
    }
    click('quicklog-save');
    await waitFor('quicklog-saved', 30000);
    show('Quick log: saved', 'quicklog-saved');
    window.history.back();
    await home();

    click('sim-double');
    await waitFor('text-countdown');
    show('Double tap: 5-second cancel window', 'text-countdown');
    await waitFor('text-result', 20000);
    show('Double tap: result (safe mode, server dry run)', 'text-result');
    click('safety-home');
    await home();

    click('sim-triple');
    await waitFor('call-countdown');
    await waitFor('call-result', 20000);
    show('Triple tap: result (safe mode)', 'call-result');
    click('safety-home');
    await home();

    // Sign out, then a throwaway account: register, onboarding, "Delete all my data".
    await cleanUp(token, before);
    before = null;
    click('home-settings');
    await waitFor('settings-screen');
    click('settings-sign-out');
    await waitFor('welcome-screen');
    console.log('\n(Signed out: back on the welcome screen.)');
    click('go-register');
    await waitFor('register-screen');
    type('register-name', 'Web check (synthetic)');
    type('register-email', `mobile-web-check-${Date.now()}@vera.example`);
    const password = Buffer.from(webcrypto.getRandomValues(new Uint8Array(18))).toString('base64');
    type('register-password', password);
    type('register-confirm', password);
    click('register-submit');
    await waitFor('contact-screen', 60000);
    throwaway = JSON.parse(window.sessionStorage.getItem('vera.session.v1')).token;
    show('Onboarding: trusted contact', 'contact-screen');
    type('contact-name', 'Robin (synthetic)');
    type('contact-phone', '+1 202 555 0142');
    type('contact-message', 'This is a Vera demo. Please check in with me.');
    click('contact-save');
    await waitFor('prefs-screen', 30000);
    show('Onboarding: preferences', 'prefs-screen');
    click('prefs-finish');
    await home();
    click('home-settings');
    await waitFor('settings-screen');
    show('Settings (new account)', 'settings-screen');
    click('settings-delete');
    await waitFor('delete-screen');
    type('delete-confirm-input', 'DELETE');
    await sleep(200);
    click('delete-confirm');
    await waitFor('welcome-screen', 30000);
    const gone = await fetch(`${API}/me`, { headers: { Authorization: `Bearer ${throwaway}` } });
    console.log(`\n(Delete all my data: back on the welcome screen; GET /me with the old token -> HTTP ${gone.status}.)`);
    if (gone.status !== 401) errors.push(`the deleted account still answers GET /me (HTTP ${gone.status})`);
    throwaway = null;
  } finally {
    if (token && before) await cleanUp(token, before);
    if (throwaway) await fetch(`${API}/me`, { method: 'DELETE', headers: { Authorization: `Bearer ${throwaway}` } });
    window.close();
    server.close();
  }
  console.log(`\nPage errors: ${errors.length}${errors.length ? `\n${errors.slice(0, 15).join('\n')}` : ''}`);
  if (errors.length) process.exitCode = 1;
}

async function snapshot(token) {
  const headers = { Authorization: `Bearer ${token}` };
  const [checkins, reflections] = await Promise.all([
    fetch(`${API}/checkins`, { headers }).then((r) => r.json()),
    fetch(`${API}/reflections`, { headers }).then((r) => r.json()),
  ]);
  return { checkins: new Set(checkins.map((c) => c.id)), reflections: new Set(reflections.map((r) => r.id)) };
}

/** Deletes only what this walk added (ids that were not there right after signing in). */
async function cleanUp(token, before) {
  const headers = { Authorization: `Bearer ${token}` };
  const after = await snapshot(token);
  let removed = 0;
  for (const id of after.checkins) {
    if (!before.checkins.has(id)) removed += (await fetch(`${API}/checkins/${id}`, { method: 'DELETE', headers })).ok ? 1 : 0;
  }
  for (const id of after.reflections) {
    if (!before.reflections.has(id)) removed += (await fetch(`${API}/reflections/${id}`, { method: 'DELETE', headers })).ok ? 1 : 0;
  }
  console.log(`\nCleaned up: deleted ${removed} entr${removed === 1 ? 'y' : 'ies'} this walk created.`);
}

main().catch((e) => {
  console.error(`\nFAILED: ${e.message}`);
  if (errors.length) console.error(errors.slice(0, 15).join('\n'));
  process.exit(1);
});
