// Minimal Chrome DevTools Protocol driver (no dependencies) and test registry.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const TESTS = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(TESTS, '..');
export const APP = process.env.APP || join(ROOT, 'TimelinePro 2.html');
export const NOW = process.env.NOW || '2027-01-20T12:00:00';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function chromePath(){
  if (process.env.CHROME) return process.env.CHROME;
  for (const n of ['google-chrome', 'chromium', 'chromium-browser'])
    try { return execFileSync('which', [n]).toString().trim(); } catch {}
  throw new Error('Chrome not found – set CHROME=/path/to/chrome');
}

export class Browser {
  async start(){
    this.dir = mkdtempSync(join(tmpdir(), 'tlp-e2e-'));
    this.proc = spawn(chromePath(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${this.dir}`, '--no-first-run',
      '--no-default-browser-check', '--disable-extensions', '--enable-unsafe-swiftshader', '--window-size=1500,950', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const portFile = join(this.dir, 'DevToolsActivePort');
    for (let i = 0; i < 200 && !(existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n')); i++) await sleep(50);
    this.port = readFileSync(portFile, 'utf8').split('\n')[0];
    await this.newPage();
  }
  async newPage(){
    if (this.ws){ try { await fetch(`http://127.0.0.1:${this.port}/json/close/${this.target}`); } catch {} this.ws.close(); }
    const t = await (await fetch(`http://127.0.0.1:${this.port}/json/new?about:blank`, { method: 'PUT' })).json();
    this.target = t.id; this.id = 0; this.wait = new Map(); this.errors = [];
    this.ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((ok, no) => { this.ws.onopen = ok; this.ws.onerror = no; });
    this.ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id){ const w = this.wait.get(m.id); if (!w) return; this.wait.delete(m.id); m.error ? w.no(new Error(m.error.message)) : w.ok(m.result); return; }
      if (m.method === 'Runtime.exceptionThrown') this.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') this.errors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
      if (m.method === 'Page.javascriptDialogOpening') this.send('Page.handleJavaScriptDialog', { accept: true });
      if (m.method === 'Page.loadEventFired') this.onload?.();
    };
    await this.send('Runtime.enable'); await this.send('Page.enable');
    await this.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
    // pin "today" so overdue flags, lanes, spend and completion dates are repeatable
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const R = Date, N = new R('${NOW}').getTime();
      const now = () => N + Math.floor(performance.now());
      window.Date = class extends R { constructor(...a){ a.length ? super(...a) : super(now()); } static now(){ return now(); } }; })();` });
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(TESTS, 'pagelib.js'), 'utf8') });
  }
  send(method, params = {}, timeout = 30000){
    const id = ++this.id;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => { this.wait.delete(id); no(new Error(`timeout: ${method}`)); }, timeout);
      this.wait.set(id, { ok: v => { clearTimeout(timer); ok(v); }, no: e => { clearTimeout(timer); no(e); } });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  /** Run a function (or expression) inside the page and return its value. */
  async run(fn, ...args){
    const expression = typeof fn === 'function' ? `(${fn})(...${JSON.stringify(args)})` : fn;
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, this.timeout || 30000);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async navigate(){
    const loaded = new Promise(ok => this.onload = ok);
    await this.send('Page.navigate', { url: pathToFileURL(APP).href });
    await loaded; await sleep(60);
  }
  /** A clean app: empty storage, sample project, default view. */
  async fresh(){
    if (this.dirtyPage) await this.newPage();
    this.dirtyPage = false;
    await this.navigate();
    await this.run('state.dirty = false; localStorage.clear()');
    await this.navigate();
    await this.run(`document.getElementById('toast').textContent = ''`);   // so the start-up message can't satisfy a test
    this.errors.length = 0;
  }
  async box(selector){
    // scroll first, let the app's scroll handlers settle, then measure – otherwise a click can land on a neighbouring row
    await this.run(s => document.querySelector(s)?.scrollIntoView({ block: 'center', inline: 'center' }), selector); await sleep(80);
    const b = await this.run(s => { const el = document.querySelector(s); if (!el) return null;
      const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, l: r.x }; }, selector);
    if (!b || !b.w) throw new Error('not visible: ' + selector);
    return b;
  }
  mouse(type, x, y, extra = {}){ return this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra }); }
  async click(selector, atLeft){ const b = await this.box(selector), x = atLeft ? b.l + 8 : b.x; await this.mouse('mouseMoved', x, b.y, { button: 'none' });
    await this.mouse('mousePressed', x, b.y); await this.mouse('mouseReleased', x, b.y); await sleep(60); }
  async drag(x0, y0, x1, y1){ await this.mouse('mousePressed', x0, y0);
    for (let i = 1; i <= 8; i++) await this.mouse('mouseMoved', x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * i / 8, { buttons: 1 });
    await this.mouse('mouseReleased', x1, y1); await sleep(80); }
  async key(key, code, vk, modifiers = 0){
    const text = key === 'Enter' ? '\r' : undefined;
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers, text });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers }); await sleep(60);
  }
  enter(){ return this.key('Enter', 'Enter', 13); }
  /** Replace the text of a field by typing, then commit with Enter. */
  async fill(selector, text, commit = true){
    await this.click(selector, true);            // left side: the middle of a narrow number box can be its step buttons
    await this.run(s => document.querySelector(s).select(), selector);
    if (text) await this.send('Input.insertText', { text }); else await this.key('Delete', 'Delete', 46);
    if (commit){ await this.enter(); await sleep(60); }
  }
  async stop(){ try { this.ws.close(); } catch {} this.proc.kill(); await sleep(300); rmSync(this.dir, { recursive: true, force: true, maxRetries: 5 }); }
}

export const results = [];
const tests = [];
export const test = (id, title, severity, fn) => tests.push({ id, title, severity, fn });
export function assert(cond, msg){ if (!cond) throw new Error(msg); }
export function eq(actual, expected, msg = 'values differ'){
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg}: expected ${e}, got ${a}`);
}
export async function runAll(browser, only){
  for (const t of tests.filter(t => !only || t.id.startsWith(only))){
    const r = { id: t.id, title: t.title, severity: t.severity, status: 'PASS', detail: '' };
    try {
      await browser.fresh();
      r.detail = (await t.fn(browser)) || '';
      assert(!browser.errors.length, 'script errors in the page: ' + browser.errors.slice(0, 3).join(' | '));
    } catch (e){ r.status = 'FAIL'; r.detail = String(e.message || e).split('\n')[0]; if (/timeout/.test(r.detail)) browser.dirtyPage = true; }
    results.push(r);
    console.log(`${r.status}  ${r.id.padEnd(5)} ${r.title}${r.status === 'FAIL' ? `\n        ${r.detail}` : ''}`);
  }
}
