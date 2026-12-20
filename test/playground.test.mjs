// <qew-playground>: pure helpers (share links, hand-off, experiments, diagnostics) plus a headless-Chrome run of the real element.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { compileProject } from '../packages/loader/loader.js';
import { compileTimeline } from '../packages/core/index.js';
import { encodeSource, decodeSource, buildFragment, parseFragment, putHandoff, takeHandoff, externalMedia, MAX_FRAGMENT } from '../packages/playground/share.js';
import { applyExperiment } from '../packages/playground/experiments.js';
import { fromError, where } from '../packages/playground/diagnostics.js';
import { chromePath, serve, launch } from './chrome.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const LIST = JSON.parse(readFileSync(`${ROOT}examples/index.json`, 'utf8'));

test('share links round-trip, including unicode, and reject junk', async () => {
  const src = readFileSync(`${ROOT}examples/pitch-deck.qew`, 'utf8') + '\ntext "Café ☕ 🚀"';
  const enc = await encodeSource(src);
  assert.match(enc, /^[zu]\.[\w-]+$/);
  assert.equal(await decodeSource(enc), src);
  assert.ok(enc.length < src.length, 'compressed');
  assert.ok(enc.length < MAX_FRAGMENT, 'a real example fits in a link');
  await assert.rejects(decodeSource('nope'));
  await assert.rejects(decodeSource('z.AAAA'));
  const bomb = await encodeSource('a'.repeat(2_000_000));
  await assert.rejects(decodeSource(bomb), /too large/);
});

test('fragments build and parse', () => {
  const f = buildFragment({ enc: 'z.abc', base: 'http://x/y/', pg: 'hero' });
  assert.deepEqual(parseFragment('#' + f), { enc: 'z.abc', base: 'http://x/y/', pg: 'hero', t: null });
  assert.deepEqual(parseFragment(''), { enc: null, base: null, pg: null, t: null });
});

test('hand-off is one-shot and expires', () => {
  const store = new Map(); const st = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  putHandoff(st, { source: 'show "x"', base: 'http://h/' });
  assert.equal(takeHandoff(st).source, 'show "x"');
  assert.equal(takeHandoff(st), null, 'consumed');
  putHandoff(st, { source: 'a' });
  assert.equal(takeHandoff(st, { now: Date.now() + 10 * 60_000 }), null, 'expired');
});

test('external media is detected for shared source', () => {
  const tl = compileTimeline('show "x"\nduration 5s\nat 0s\n  image "a.png" on track a\n  image "https://evil.example/p.gif" on track b\n  image "data:image/gif;base64,R0lGOD" on track c');
  assert.deepEqual(externalMedia(tl, 'http://localhost:1/examples/', 'http://localhost:1'), ['https://evil.example/p.gif']);
});

test('diagnostics carry line and a best-effort column', () => {
  const src = 'show "x"\nduration 5s\nat 1s\n  text "hi" nonsense 4';
  let err; try { compileTimeline(src); } catch (e) { err = e; }
  const d = fromError(src, err);
  assert.equal(d.severity, 'error'); assert.equal(d.line, 4); assert.ok(d.column >= 1);
  assert.match(where(d), /^Line 4, column \d+$/);
});

test('every guided experiment in the manifest applies and still compiles cleanly', async () => {
  let n = 0;
  for (const e of LIST) {
    assert.ok(e.experiments?.length, `${e.file} needs at least one suggested experiment`);
    const src = readFileSync(`${ROOT}examples/${e.file}`, 'utf8');
    for (const x of e.experiments) {
      n++;
      assert.ok(x.label && x.edits?.length, `${e.file}: experiment shape`);
      const r = applyExperiment(src, x);
      assert.ok(r.ok, `${e.file} "${x.label}": missing ${JSON.stringify(r.missing)}`);
      assert.notEqual(r.source, src, `${e.file} "${x.label}" changes the source`);
      const compileExample = text => compileProject({ name: e.file, text }, { seed: 'test', read: async path => readFileSync(`${ROOT}examples/${path}`, 'utf8') }).then(r => r.timeline);
      const tl = await compileExample(r.source);
      assert.deepEqual(tl.warnings, [], `${e.file} "${x.label}" compiles without warnings`);
      assert.notEqual(JSON.stringify(tl), JSON.stringify(await compileExample(src)), `${e.file} "${x.label}" changes the compiled composition (not just a comment)`);
      if (x.seek != null) assert.ok(x.seek >= 0 && x.seek <= tl.composition.duration, `${e.file} "${x.label}" seek is inside the composition`);
    }
  }
  assert.ok(n >= 15);
});

test('experiments never partially apply', () => {
  const r = applyExperiment('a b c', { edits: [{ find: 'a', replace: 'x' }, { find: 'zzz', replace: 'y' }] });
  assert.equal(r.ok, false); assert.equal(r.source, 'a b c');
});

test('relative-timing experiments really re-time dependants', () => {
  const run = (file, label) => { const src = readFileSync(`${ROOT}examples/${file}`, 'utf8'); const e = LIST.find(x => x.file === file).experiments.find(x => x.label === label); return [compileTimeline(src, { seed: 't' }), compileTimeline(applyExperiment(src, e).source, { seed: 't' })]; };
  const starts = (tl, track) => tl.clips.filter(c => c.track === track).map(c => +c.start.toFixed(3));
  let [a, b] = run('pitch-deck.qew', 'Extend the opening slide to 12 s');
  assert.deepEqual(starts(a, 'slide'), [0, 8, 22, 36, 50]); assert.deepEqual(starts(b, 'slide'), [0, 12, 26, 40, 54]);
  [a, b] = run('news-lower-thirds.qew', 'Move the second name card to 12 s');
  assert.equal(a.clips.find(c => c.text?.startsWith('Transport')).start, 10); assert.equal(b.clips.find(c => c.text?.startsWith('Transport')).start, 12);
  [a, b] = run('photo-slideshow.qew', '3 s dissolves');
  assert.equal(a.clips.filter(c => c.track === 'photo').at(0).transitions.out.duration, 1.5); assert.equal(b.clips.filter(c => c.track === 'photo').at(0).transitions.out.duration, 3);
  [a, b] = run('lyric-video.qew', 'Tempo 120 bpm');
  assert.equal(starts(a, 'lyric')[1], 2.5); assert.equal(starts(b, 'lyric')[1], 2);
  const music = tl => tl.clips.find(c => c.track === 'music');
  assert.equal(music(a).props.rate, music(b).props.rate, 'plain BPM change does not claim to retime the soundtrack');
});

test('flagship and banner examples exist', () => {
  assert.ok(LIST.find(e => e.file === 'qew-in-18-seconds.qew'));
  const ad = compileTimeline(readFileSync(`${ROOT}examples/rich-media-300x250.qew`, 'utf8'));
  assert.deepEqual([ad.composition.width, ad.composition.height], [300, 250]);
});

test('<qew-playground> in a real browser', { skip: !chromePath() && 'Chrome not found', timeout: 90_000 }, async t => {
  const server = await serve(ROOT), chrome = await launch();
  t.after(async () => { await chrome.close(); server.close(); });
  const page = await chrome.page(`${server.url}/packages/playground/demo.html`);
  await page.viewport(1300, 900);
  const wait = cond => page.eval(`new Promise(r => { const t0 = Date.now(); const f = () => (${cond}) ? r(true) : Date.now() - t0 > 8000 ? r(false) : setTimeout(f, 80); f(); })`);
  assert.ok(await wait(`document.querySelector('#full')?.timeline?.clips.length`), 'compiled the .qew file');
  const R = code => page.eval(`(async () => { const pg = document.querySelector('#full'); const ta = pg.shadowRoot.querySelector('textarea'); const sleep = ms => new Promise(r => setTimeout(r, ms)); ${code} })()`);

  // live compile: edit text -> debounced -> preview and timeline update; playhead is kept
  const r1 = await R(`pg.seek(2); ta.value = ta.value.replace('HELLO WORLD', 'HELLO QEW'); ta.dispatchEvent(new Event('input')); await sleep(600);
    return { text: pg.timeline.clips.find(c => c.type === 'text').text, t: pg.currentTime, valid: pg.valid, bar: [...pg.shadowRoot.querySelectorAll('.tlv .clip')].some(c => c.textContent.includes('HELLO QEW')) };`);
  assert.deepEqual(r1, { text: 'HELLO QEW', t: 2, valid: true, bar: true });

  // relative timing reaches the timeline view
  // invalid source: diagnostics with line + column, last good preview kept
  const r2 = await R(`ta.value += '\\nat 3s\\n  bogus "x"\\n'; ta.dispatchEvent(new Event('input')); await sleep(600);
    return { valid: pg.valid, d: pg.diagnostics[0], keeps: pg.timeline.clips.find(c => c.type === 'text').text, pill: pg.shadowRoot.querySelector('.pill').textContent, marked: pg.shadowRoot.querySelectorAll('.gut .bad').length, screen: !!pg.shadowRoot.querySelector('.stagebox video, .stagebox img, .stagebox div') };`);
  assert.equal(r2.valid, false); assert.equal(r2.d.line, 35); assert.ok(r2.d.column >= 1); assert.equal(r2.keeps, 'HELLO QEW');
  assert.match(r2.pill, /^✕ Line 35/); assert.equal(r2.marked, 1); assert.ok(r2.screen);

  // reset restores the original and is undoable text-wise; API round trip
  const r3 = await R(`pg.reset(); await sleep(200); const ok = pg.source.includes('HELLO WORLD') && pg.valid; pg.source = pg.source.replace('20s', '25s'); await sleep(100); return { ok, dur: pg.duration, url: await pg.shareUrl() };`);
  assert.ok(r3.ok); assert.equal(r3.dur, 25); assert.match(r3.url, /#pg=full&qew=z\./);

  // scrubbing from the timeline: click at 50% of the lanes seeks to half the duration
  const r4 = await R(`const lanes = pg.shadowRoot.querySelector('.tlv .lanes'); const b = lanes.getBoundingClientRect();
    lanes.dispatchEvent(new PointerEvent('pointerdown', { clientX: b.left + b.width / 2, clientY: b.top + 5, pointerId: 1, bubbles: true })); lanes.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true }));
    return { t: pg.currentTime, d: pg.duration };`);
  assert.ok(Math.abs(r4.t - r4.d / 2) < 0.6, `timeline click seeks (${r4.t} of ${r4.d})`);

  // the inline-source instance, and cleanup when removed
  const r5 = await page.eval(`(async () => { const sleep = ms => new Promise(r => setTimeout(r, ms)); const pg = document.querySelectorAll('qew-playground')[1]; await pg.ready; const n = pg.timeline.composition.title;
    pg.remove(); await sleep(50); return { n, left: document.querySelectorAll('qew-playground').length }; })()`);
  assert.equal(r5.n, 'Hello Qew'); assert.equal(r5.left, 2);

  // experiments edit the source and mark their button
  const r6 = await page.eval(`(async () => { const sleep = ms => new Promise(r => setTimeout(r, ms)); const pg = document.querySelector('#full');
    pg.experiments = [{ label: 'Retitle', hint: 'h', edits: [{ find: 'HELLO WORLD', replace: 'HI THERE' }] }]; pg.source = pg.source.replace('HELLO QEW', 'HELLO WORLD');
    await sleep(100); pg.shadowRoot.querySelector('.exp button[data-i="0"]').click(); await sleep(500);
    return { src: pg.source.includes('HI THERE'), pressed: pg.shadowRoot.querySelector('.exp button[data-i="0"]').getAttribute('aria-pressed'), text: pg.timeline.clips.find(c => c.type === 'text').text }; })()`);
  assert.deepEqual(r6, { src: true, pressed: 'true', text: 'HI THERE' });

  // a share link restores the composition into an element with the same id (and blocks external media until allowed)
  const enc = await encodeSource('show "Shared"\nsize 640x360\nduration 4s\nat 0s\n  image "https://evil.example/x.png"\n  text "from a link" duration 3s');
  const p2 = await chrome.page(`${server.url}/packages/playground/demo.html#pg=full&qew=${enc}`);
  await p2.viewport(1300, 900);
  const r7 = await p2.eval(`(async () => { const pg = document.querySelector('#full'); await pg.ready; await new Promise(r => setTimeout(r, 400));
    return { title: pg.timeline.composition.title, blocked: pg.diagnostics.some(d => /Blocked external media/.test(d.message)), imgs: [...pg.shadowRoot.querySelectorAll('.stagebox img')].map(i => i.src) }; })()`);
  assert.equal(r7.title, 'Shared'); assert.ok(r7.blocked); assert.ok(r7.imgs.every(s => !s.includes('evil.example')), 'no request to the external host');

  // Open in Studio: the *modified* source arrives (same-origin hand-off, then a link fragment)
  const handed = 'show "Edited in playground"\nsize 640x360\nduration 3s\nat 0s\n  text "mine" duration 2s';
  await page.eval(`localStorage.setItem('qew-studio:handoff', JSON.stringify({ source: ${JSON.stringify(handed)}, base: location.origin + '/examples/', at: Date.now() }))`);
  const studio = await chrome.page(`${server.url}/packages/studio/index.html#handoff`);
  await studio.viewport(1300, 900);
  const wantStudio = code => studio.eval(`new Promise(r => { const t0 = Date.now(); const f = () => { const v = (${code}); return v ? r(v) : Date.now() - t0 > 8000 ? r(null) : setTimeout(f, 100); }; f(); })`);
  assert.equal(await wantStudio(`document.querySelector('#editor')?.value.startsWith('show "Edited in playground"') && window.qewStudio?.timeline?.composition.title`), 'Edited in playground');
  assert.equal(await studio.eval(`localStorage.getItem('qew-studio:handoff')`), null, 'hand-off is consumed');
  const studio2 = await chrome.page(`${server.url}/packages/studio/index.html#qew=${await encodeSource(handed)}`);
  await studio2.viewport(1300, 900);
  assert.equal(await studio2.eval(`new Promise(r => { const t0 = Date.now(); const f = () => document.querySelector('#editor')?.value.includes('Edited in playground') ? r(true) : Date.now() - t0 > 8000 ? r(false) : setTimeout(f, 100); f(); })`), true, 'fragment hand-off works across origins');

  // the standalone bundle (classic script, no modules) behaves the same
  const solo = await chrome.page(`${server.url}/packages/playground/standalone.html`);
  await solo.viewport(1300, 900);
  await solo.eval(`new Promise(r => { const t0 = Date.now(); const f = () => document.getElementById('solo')?.timeline || Date.now() - t0 > 8000 ? r(true) : setTimeout(f, 80); f(); })`);
  const r8 = await solo.eval(`(async () => { const pg = document.getElementById('solo'); const ta = pg.shadowRoot.querySelector('textarea');
    ta.value = ta.value.replace('3s fade in 300ms out 300ms\\n', '5s fade in 300ms out 300ms\\n'); ta.dispatchEvent(new Event('input')); await new Promise(r => setTimeout(r, 600));
    return { d: pg.duration, valid: pg.valid, starts: pg.timeline.clips.map(c => c.start) }; })()`);
  assert.equal(r8.valid, true); assert.equal(r8.d, 6); assert.equal(r8.starts.length, 2);
});

test('dist/qew-playground.js is current and the npm package is publishable', () => {
  const pkgPath = `${ROOT}packages/playground/package.json`, pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const dist = `${ROOT}packages/playground/dist/qew-playground.js`, before = readFileSync(dist, 'utf8');
  assert.equal(spawnSync('node', [`${ROOT}packages/playground/build.mjs`]).status, 0);
  assert.equal(readFileSync(dist, 'utf8'), before, 'run `node packages/playground/build.mjs` and commit dist/');
  assert.match(before, /^\/\*! @qew-studio\/qew-playground \d+\.\d+\.\d+/);
  assert.doesNotMatch(before, /^\s*(import|export)\s/m, 'no module syntax: usable as a classic script');
  assert.equal(pkg.name, '@qew-studio/qew-playground');
  assert.deepEqual([...pkg.files].sort(), ['LICENSE', 'README.md', 'dist/qew-playground.js']);
  const root = JSON.parse(readFileSync(`${ROOT}package.json`, 'utf8')).version;
  assert.equal(pkg.version, root, 'root and playground versions match');
  assert.equal(JSON.parse(readFileSync(`${ROOT}packages/player/package.json`, 'utf8')).version, root, 'root and player versions match');
  const pack = spawnSync('npm', ['pack', '--dry-run', '--json'], { cwd: `${ROOT}packages/playground`, encoding: 'utf8' });
  assert.equal(pack.status, 0, pack.stderr);
  assert.deepEqual(JSON.parse(pack.stdout)[0].files.map(f => f.path).sort(), ['LICENSE', 'README.md', 'dist/qew-playground.js', 'package.json']);
});

test('poster shows a chosen moment until something plays, then play starts from 0', { skip: !chromePath() && 'Chrome not found', timeout: 60_000 }, async t => {
  const server = await serve(ROOT), chrome = await launch();
  t.after(async () => { await chrome.close(); server.close(); });
  const page = await chrome.page(`${server.url}/packages/playground/demo.html`);
  const r = await page.eval(`(async () => {
    const w = ms => new Promise(r => setTimeout(r, ms));
    await customElements.whenDefined('qew-playground');
    const mk = attrs => { const e = document.createElement('qew-playground'); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      e.innerHTML = '<script type="text/qew">show "p"\\nsize 640x360\\nduration 10s\\nat 0.5s\\n  text "Title" duration 8s<\\/script>'; document.body.append(e); e.scrollIntoView(); return e; };   // elements boot lazily, once visible
    const a = mk({ poster: '3', editable: '' }); await a.ready; await w(300);
    const out = { posterTime: a.currentTime, paused: a.paused };
    await a.play(); await w(300); out.afterPlay = [a.currentTime < 1, a.paused];
    a.pause(); a.seek(5); out.afterSeek = a.currentTime;
    const b = mk({ editable: '' }); await b.ready; await w(300); out.noPoster = b.currentTime;
    const c = mk({ poster: '99' }); await c.ready; await w(300); out.clamped = c.currentTime;
    return out;
  })()`);
  assert.ok(Math.abs(r.posterTime - 3) < 0.05 && r.paused, JSON.stringify(r));
  assert.deepEqual(r.afterPlay, [true, false], 'playing starts from the beginning');
  assert.equal(r.afterSeek, 5);
  assert.equal(r.noPoster, 0);
  assert.equal(r.clamped, 10, 'poster is clamped to the duration');
});
