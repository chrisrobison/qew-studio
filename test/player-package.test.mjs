// The published `qew-player` bundle: dist is current, one self-contained file, and works from a plain <script> tag.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { chromePath, serve, launch } from './chrome.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const PKG = JSON.parse(await readFile(`${ROOT}packages/player/package.json`, 'utf8'));

test('dist/qew-player.js is up to date with the sources', async () => {
  const before = await readFile(`${ROOT}packages/player/dist/qew-player.js`, 'utf8');
  assert.equal(spawnSync('node', [`${ROOT}packages/player/build.mjs`]).status, 0);
  assert.equal(await readFile(`${ROOT}packages/player/dist/qew-player.js`, 'utf8'), before, 'run `node packages/player/build.mjs` and commit dist/');
  assert.match(before, /^\/\*! @qew-studio\/qew-player \d+\.\d+\.\d+/);
  assert.doesNotMatch(before, /^\s*(import|export)\s/m, 'no module syntax: usable as a classic script');
  assert.ok(before.length < 130_000); // compiler, includes, live variables and keyframe evaluation; ~37 KB gzip
});

test('package metadata is publishable', async () => {
  assert.equal(PKG.name, '@qew-studio/qew-player');
  assert.deepEqual(PKG.files.sort(), ['LICENSE', 'README.md', 'dist/qew-player.js', 'qew-player.d.ts']);
  assert.equal(JSON.parse(await readFile(`${ROOT}package.json`, 'utf8')).version, PKG.version, 'root and package versions match');
  const pack = spawnSync('npm', ['pack', '--dry-run', '--json'], { cwd: `${ROOT}packages/player`, encoding: 'utf8' });
  assert.equal(pack.status, 0, pack.stderr);
  assert.deepEqual(JSON.parse(pack.stdout)[0].files.map(f => f.path).sort(), ['LICENSE', 'README.md', 'dist/qew-player.js', 'package.json', 'qew-player.d.ts']);
});

test('works from a plain script tag: inline script, .qew src, no module imports', { skip: !chromePath() && 'Chrome not found', timeout: 60_000 }, async t => {
  const server = await serve(ROOT), chrome = await launch();
  t.after(async () => { await chrome.close(); server.close(); });
  const page = await chrome.page(`${server.url}/examples/embed.html`);
  const r = await page.eval(`(async () => {
    const s = document.createElement('script'); s.src = '/packages/player/dist/qew-player.js';
    await new Promise((ok, no) => { s.onload = ok; s.onerror = () => no(new Error('load failed')); document.head.append(s); });
    const mk = html => { const d = document.createElement('div'); d.innerHTML = html; document.body.append(d); return d.firstElementChild; };
    const ready = p => new Promise((ok, no) => { p.addEventListener('ready', () => ok(p), { once: true }); p.addEventListener('error', e => no(new Error(e.detail.message)), { once: true }); });
    const a = mk('<qew-player controls autohide><script type="text/qew">show "x"\\nsize 320x180\\nduration 3s\\nat 0s\\n  text "Hi" duration 3s<\\/script></qew-player>');
    const b = mk('<qew-player src="/examples/titles-and-overlays.qew" controls></qew-player>');
    await Promise.all([ready(a), ready(b)]);
    await a.play(); await new Promise(r => setTimeout(r, 400));
    return { defined: !!customElements.get('qew-player'), a: [a.duration, a.paused, a.currentTime > 0], b: b.duration > 0, text: a.shadowRoot.querySelector('.stage').textContent };
  })()`);
  assert.equal(r.defined, true);
  assert.deepEqual(r.a, [3, false, true]);
  assert.equal(r.b, true, 'a .qew file loaded by src compiles (the parser is in the bundle)');
  assert.match(r.text, /Hi/);
});

test('landing page: the hero is a live, editable playground that highlights the active script lines', { skip: !chromePath() && 'Chrome not found', timeout: 60_000 }, async t => {
  const server = await serve(ROOT), chrome = await launch();
  t.after(async () => { await chrome.close(); server.close(); });
  const page = await chrome.page(`${server.url}/index.html`);
  await page.viewport(1300, 900);
  const wait = c => page.eval(`new Promise(r => { let n = 0; const f = () => (${c}) ? r(true) : ++n > 100 ? r(false) : setTimeout(f, 100); f(); })`);
  assert.equal(await wait(`document.getElementById('hero')?.timeline`), true);
  assert.equal(await page.eval(`document.querySelector('h1').textContent`), 'Multimedia as code.');
  assert.equal(await page.eval(`document.getElementById('hero').shadowRoot.querySelectorAll('.gut div').length > 20`), true, 'the source is on screen without any click');
  await page.eval(`document.getElementById('hero').pause(); document.getElementById('hero').seek(2)`);
  await wait(`document.getElementById('hero').shadowRoot.querySelectorAll('.hl .on').length > 0`);
  const on = await page.eval(`[...document.getElementById('hero').shadowRoot.querySelectorAll('.hl .on')].map(n => n.textContent.trim())`);
  assert.ok(on.includes('text "Multimedia as code." as title') && on.includes('size 84'), 'the clip on screen and its property lines are highlighted');
  assert.ok(!on.some(l => l.includes('Ship it')), 'a clip that has not started is not');
  // typing changes the composition: the visitor can edit within seconds
  const r = await page.eval(`(async () => { const pg = document.getElementById('hero'), ta = pg.shadowRoot.querySelector('textarea'); ta.value = ta.value.replace('Multimedia as code.', 'Changed!'); ta.dispatchEvent(new Event('input')); await new Promise(r => setTimeout(r, 600)); return pg.timeline.clips.find(c => c.text).text; })()`);
  assert.equal(r, 'Changed!');
  assert.equal(await page.eval(`[...document.images].filter(i => i.complete && !i.naturalWidth).length`), 0);
  assert.equal(await page.eval(`document.documentElement.scrollWidth <= innerWidth`), true, 'no horizontal overflow');
});
