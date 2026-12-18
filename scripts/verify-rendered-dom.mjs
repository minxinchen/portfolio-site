import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { access, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, extname, join, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { connect } from './cdp-websocket.mjs';

const pages = ['/', '/about.html', '/journal/b2b-lcp-isolation-test.html',
  '/tools/wp-search-lab/', '/tools/puzzle-crm-studio/', '/tools/survival-evidence-lab/'];
const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.xml': 'application/xml', '.txt': 'text/plain', '.png': 'image/png',
  '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2',
};
const root = await realpath(fileURLToPath(new URL('../public/', import.meta.url)));

async function serve(req, res) {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = await realpath(join(root, path, path.endsWith('/') ? 'index.html' : ''));
    if (!file.startsWith(root + sep)) return res.writeHead(403).end();
    const type = types[extname(file)] ?? 'application/octet-stream';
    const body = await readFile(file);
    const charset = /^(text\/|application\/(json|xml)|image\/svg)/.test(type) ? '; charset=utf-8' : '';
    res.writeHead(200, { 'Content-Type': type + charset, 'Cache-Control': 'no-store' }).end(body);
  } catch (error) {
    // Chrome requests a default icon even on pages with no icon link.
    const implicitIcon = req.url === '/favicon.ico' && error.code === 'ENOENT';
    res.writeHead(implicitIcon ? 204 : 404).end();
  }
}

async function chromePath() {
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
  const explicit = process.env.CHROME_PATH;
  const candidates = explicit !== undefined ? [explicit] : [
    ...(process.env.PATH ?? '').split(delimiter).filter(Boolean).flatMap(dir => names.map(n => join(dir, n))),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ...names.map(n => '/usr/bin/' + n),
  ];
  for (const file of candidates) {
    try {
      await access(file, constants.X_OK);
      if ((await stat(file)).isFile()) return await realpath(file);
    } catch { /* try the next installation */ }
  }
  if (explicit !== undefined) throw Error('CHROME_PATH is missing or not executable: ' + explicit);
  if (process.argv.includes('--allow-missing-chrome') || process.env.ALLOW_MISSING_CHROME === '1') return;
  throw Error('Install Chrome/Chromium or set CHROME_PATH. Use --allow-missing-chrome only to opt out.');
}

// Serialized into the inspected page. Range rectangles locate text even in tall containers.
async function inspect() {
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const problems = [];
  const visible = el => el && !el.closest('[hidden],[aria-hidden="true"]')
    && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.getClientRects().length;
  const intersects = r => r.top < innerHeight && r.bottom > 0 && r.left < innerWidth && r.right > 0
    && r.width > 0 && r.height > 0;
  const above = el => visible(el) && intersects(el.getBoundingClientRect());
  const normalize = text => text.replace(/\s+/g, ' ').trim();
  if ([...document.querySelectorAll('link[rel~="icon"]')].some(link => link.href === location.origin + '/favicon.ico')) {
    const icon = await fetch('/favicon.ico');
    if (icon.status === 204) problems.push('missing declared favicon.ico');
  }
  const width = document.documentElement.scrollWidth;
  if (width > innerWidth) problems.push('overflow ' + width + ' > ' + innerWidth);
  const questions = [...document.querySelectorAll('details > summary')]
    .filter(s => visible(s.parentElement) && visible(s))
    .map(s => normalize(s.innerText)).filter(q => q.endsWith('？'));
  const expected = [...document.head.querySelectorAll('script[type="application/ld+json"]')]
    .flatMap(s => {
      const data = JSON.parse(s.textContent);
      return data['@graph'] ?? data;
    }).filter(n => n['@type'] === 'FAQPage').flatMap(n => n.mainEntity.map(q => normalize(q.name)));
  if (JSON.stringify(questions) !== JSON.stringify(expected)) {
    problems.push('FAQ visible ' + JSON.stringify(questions) + ' expected ' + JSON.stringify(expected));
  }
  if (location.pathname.startsWith('/tools/')) {
    const ready = {
      '/tools/wp-search-lab/': '#main #fetch-url',
      '/tools/puzzle-crm-studio/': '.kanban-board',
      '/tools/survival-evidence-lab/': '#km-phack svg',
    }[location.pathname];
    if (!document.querySelector(ready)) problems.push('missing rendered ' + ready);
    if (![...document.querySelectorAll('h1')].some(el => above(el) && el.innerText.trim())) {
      problems.push('tool heading below fold or missing');
    }
    const bio = /生醫資訊與醫學工程碩士|醫材臨床支援|作者簡介|關於作者/;
    const landmarks = [
      '.bio', '.author', '[class*="author-"]', '[class*="-bio"]', '[id*="author"]', '[id*="bio"]',
      '[itemprop="author"]', '[rel="author"]', '[aria-label*="author" i]', '[aria-label*="bio" i]',
      '[aria-label*="作者"]',
    ];
    for (const el of document.querySelectorAll(landmarks.join(','))) {
      if (above(el)) problems.push('author landmark above fold: ' + el.outerHTML.slice(0, 100));
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let text = '';
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.data.trim() || !visible(node.parentElement)) continue;
      range.selectNodeContents(node);
      if ([...range.getClientRects()].some(intersects)) text += node.data;
    }
    const match = text.replace(/\s/g, '').match(bio);
    if (match) problems.push('bio above fold: ' + match[0]);
  }
  return { problems, faq: questions.length, path: location.pathname, width: innerWidth, height: innerHeight };
}

async function verify(cdp, sessions, origin, path, width, height) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const errors = new Set();
  const idle = new Set();
  sessions.set(sessionId, ({ method, params: p }) => {
    if (method === 'Page.lifecycleEvent' && p.name === 'networkIdle') idle.add(p.loaderId);
    if (method === 'Runtime.exceptionThrown') errors.add(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && ['error','assert'].includes(p.type)) {
      errors.add('console: ' + p.args.map(a => a.value ?? a.description).join(' '));
    }
    if (method === 'Log.entryAdded' && p.entry.level === 'error') errors.add(p.entry.text + ' ' + (p.entry.url ?? ''));
    if (method === 'Network.responseReceived' && p.response.status >= 400) errors.add(p.response.status + ' ' + p.response.url);
    if (method === 'Network.loadingFailed' && !p.canceled) errors.add(p.errorText);
  });
  try {
    for (const domain of ['Page','Runtime','Log','Network']) await send(domain + '.enable');
    await send('Page.setLifecycleEventsEnabled', { enabled: true });
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    const { loaderId, errorText } = await send('Page.navigate', { url: origin + path });
    if (errorText) throw Error(errorText);
    const deadline = Date.now() + 15000;
    while (!idle.has(loaderId) && Date.now() < deadline) await delay(50);
    if (!idle.has(loaderId)) errors.add('networkIdle timeout');
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression: '(' + inspect.toString() + ')()', awaitPromise: true, returnByValue: true,
    });
    if (exceptionDetails) throw Error(result.description ?? exceptionDetails.text);
    const actual = result.value;
    if (actual.path !== path || actual.width !== width || actual.height !== height) {
      errors.add('unexpected navigation or viewport ' + JSON.stringify(actual));
    }
    for (const problem of actual.problems) errors.add(problem);
    if (errors.size) throw Error([...errors].join('\n'));
    console.log('PASS', path, width + 'x' + height, 'FAQ=' + actual.faq);
  } finally {
    sessions.delete(sessionId);
    await cdp.send('Target.closeTarget', { targetId });
  }
}

async function run(binary) {
  const server = createServer(serve);
  const profile = await mkdtemp(join(tmpdir(), 'portfolio-dom-'));
  let chrome, closed, cdp;
  let diagnostics = '';
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    chrome = spawn(binary, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run',
      '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile,
      'about:blank'], { stdio: ['ignore','ignore','pipe'] });
    closed = new Promise(resolve => chrome.once('close', resolve));
    chrome.on('error', error => { diagnostics = error.message; });
    chrome.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-2000); });
    const sessions = new Map();
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && chrome.pid && chrome.exitCode === null && !chrome.signalCode) {
      const info = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
      const [port, path] = info.split('\n');
      if (port && path) {
        cdp = await connect('ws://127.0.0.1:' + port + path, msg => sessions.get(msg.sessionId)?.(msg));
        break;
      }
      await delay(50);
    }
    if (!cdp) throw Error('Chrome failed to start: ' + diagnostics);
    const failures = [];
    for (const path of pages) for (const [width, height] of [[1440,900],[390,844]]) {
      try { await verify(cdp, sessions, origin, path, width, height); }
      catch (error) { failures.push(path + ' ' + width + 'x' + height + ' ' + error.message); }
    }
    if (failures.length) throw Error(failures.join('\n'));
  } finally {
    cdp?.close();
    server.close();
    server.closeAllConnections();
    if (chrome?.pid && chrome.exitCode === null && !chrome.signalCode) {
      chrome.kill();
      const timer = setTimeout(() => chrome.kill('SIGKILL'), 3000);
      await closed;
      clearTimeout(timer);
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

try {
  const binary = await chromePath();
  if (binary) await run(binary);
  else console.log('SKIP Chrome unavailable (explicit opt-in)');
} catch (error) {
  console.error('DOM verification failed:', error.message);
  process.exitCode = 1;
}
