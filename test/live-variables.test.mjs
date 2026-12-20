import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFile } from 'node:fs/promises';
import { bundleRuntime } from '../packages/export/bundle.js';
import { buildHtml } from '../packages/export/html.js';
import { compileTimeline, evaluate } from '../packages/core/index.js';
import { QewPlayer } from '../packages/runtime/player.js';
import { makeDom } from './fake-dom.mjs';
import { chromePath, serve, launch } from './chrome.mjs';

const SOURCE = `duration 10s
var headline "Initial"
var count 1
var flags
  "one"
var story
  title "First"
at 0s
  text "${'${headline}'}: ${'${story.title}'} (${'${count}'})" on track title duration 10s
  audio "music.mp3" on track music duration 10s loop
at 5s
  text $headline on track later duration 5s`;
const makePlayer = timeline => {
  const { container } = makeDom();
  return new QewPlayer(container, timeline, { raf: null, now: () => 0 });
};

test('live variables update bound text in place, including future clips, without changing media or the clock', async () => {
  const timeline = compileTimeline(SOURCE), p = makePlayer(timeline);
  p.seek(2); await p.play();
  const voice = [...p.entries.values()].find(e => e.clip.type === 'audio').el;
  const plays = voice.playCalls, text = [...p.entries.values()].find(e => e.clip.track === 'title').el;
  const events = []; p.on('variablechange', e => events.push(e));
  assert.equal(p.set('headline', 'Breaking').set('count', 7), p);
  assert.equal(p.currentTime, 2); assert.equal(p.playing, true);
  assert.equal(voice.playCalls, plays); assert.equal([...p.entries.values()].find(e => e.clip.type === 'audio').el, voice);
  assert.equal([...p.entries.values()].find(e => e.clip.track === 'title').el, text);
  assert.equal(text.textContent, 'Breaking: First (7)');
  assert.deepEqual(events[0], { name: 'headline', value: 'Breaking', previous: 'Initial' });
  p.seek(6); assert.equal([...p.entries.values()].find(e => e.clip.track === 'later').el.textContent, 'Breaking');
  p.pause(); p.set('headline', 'Paused'); assert.match(text.textContent, /^Paused/);
  p.seek(0); assert.equal(p.get('headline'), 'Paused');
  assert.equal(timeline.variables.headline.value, 'Initial');
  assert.equal(evaluate(timeline, 2).layers.find(l => l.type === 'text').text, 'Initial: First (1)');
  p.load(timeline); assert.equal(p.get('headline'), 'Initial'); p.destroy();
});

test('variable values and snapshots cannot mutate another player, its IR, or a value retained by the caller', () => {
  const timeline = compileTimeline(SOURCE), a = makePlayer(timeline), b = makePlayer(timeline);
  const story = { title: 'Changed' };
  a.set('story', runInNewContext('({ title: "Cross-frame value" })'));
  assert.equal(a.get('story').title, 'Cross-frame value');
  a.set('story', story); story.title = 'Mutated';
  const read = a.get('story'); read.title = 'Mutated again';
  const values = a.variables; values.story.title = 'Still isolated';
  a.on('variablechange', e => { if (e.name === 'story') e.value.title = 'Event mutation'; });
  a.set('story', { title: 'Final' });
  assert.equal(a.get('story').title, 'Final'); assert.equal(b.get('story').title, 'First');
  assert.equal(timeline.variables.story.value.title, 'First');
  a.destroy(); b.destroy();
});

test('invalid live updates throw without changing values, rendering or emitting events', () => {
  const p = makePlayer(compileTimeline(SOURCE)); let events = 0; p.on('variablechange', () => events++);
  const cyclic = {}; cyclic.self = cyclic;
  for (const [name, value] of [['unknown', 'x'], ['count', 'two'], ['count', NaN], ['count', Infinity], ['story', null], ['story', new Date()], ['story', cyclic], ['story', { title: undefined }], ['flags', {}]]) {
    assert.throws(() => p.set(name, value), /Unknown runtime variable|expects|JSON|plain objects/);
  }
  assert.throws(() => p.get('unknown'), /Unknown runtime variable/);
  assert.equal(events, 0); assert.equal(p.get('count'), 1); assert.equal(p.get('story').title, 'First'); p.destroy();
});

test('browser live variables: included instances, player events, classic bundles, gallery controls and canvas snapshots', { skip: !chromePath() && 'Chrome not found', timeout: 60_000 }, async t => {
  const root = new URL('..', import.meta.url).pathname;
  const runtime = await bundleRuntime(path => readFile(`${root}packages/${path}`, 'utf8'));
  const exported = buildHtml({ timeline: compileTimeline('duration 3s\nvar title "Original"\nat 0s\n  text $title duration 3s'), runtime });
  const server = await serve(root, { handler: (req, res) => { if (req.url !== '/live-export.html') return false; res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(exported); return true; } }), chrome = await launch();
  t.after(async () => { await chrome.close(); server.close(); });
  const page = await chrome.page(`${server.url}/examples/index.html#pg=broadcast-components`);
  await page.viewport(1400, 1000);
  const wait = expr => page.eval(`new Promise((ok, no) => { const end = Date.now() + 8000; const tick = () => { if (${expr}) ok(true); else if (Date.now() > end) no(new Error('Timed out')); else setTimeout(tick, 30); }; tick(); })`);
  await wait("document.querySelector('qew-playground')?.timeline && document.querySelector('qew-playground').valid");
  await t.test('gallery controls update a live included instance and reset its initial value', async () => {
    const r = await page.eval(`(() => {
      const pg = document.querySelector('qew-playground'); pg.pause(); pg.seek(5);
      const source = pg.source, input = document.querySelector('.live-values input[name="guest.name"]');
      input.value = 'LIVE UPDATE'; document.querySelector('.live-values').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      return { text: pg.shadowRoot.querySelector('.stagebox').textContent, value: pg.get('guest.name'), other: pg.get('expert.name'), sourceUnchanged: source === pg.source, time: pg.currentTime };
    })()`);
    assert.match(r.text, /LIVE UPDATE/); assert.equal(r.value, 'LIVE UPDATE'); assert.equal(r.other, 'Dr. Ilan Peretz'); assert.equal(r.sourceUnchanged, true); assert.equal(r.time, 5);
    await page.eval(`document.querySelector('.live-values button[type=button]').click()`);
    assert.equal(await page.eval(`document.querySelector('qew-playground').get('guest.name')`), 'Maya Okafor');
  });
  await t.test('web component and classic build expose isolated values and variablechange events', async () => {
    const other = await chrome.page(`${server.url}/test/fixtures/includes/main.qew`);
    const r = await other.eval(`(async () => {
      const script = document.createElement('script'); script.src = '/packages/player/dist/qew-player.js'; document.head.append(script); await new Promise((ok, no) => { script.onload = ok; script.onerror = no; });
      const p = document.createElement('qew-player'), second = document.createElement('qew-player'); document.body.append(p, second);
      await Promise.all([p.load('/examples/broadcast-components.qew'), second.load('/examples/broadcast-components.qew')]);
      p.seek(5); let event; p.addEventListener('variablechange', e => event = e.detail);
      p.set('guest.name', 'On air');
      const result = { text: p.shadowRoot.querySelector('.stage').textContent, event, time: p.currentTime, other: second.get('guest.name') }; p.remove(); second.remove(); return result;
    })()`);
    assert.match(r.text, /On air/); assert.equal(r.time, 5); assert.equal(r.other, 'Maya Okafor'); assert.deepEqual(r.event, { name: 'guest.name', value: 'On air', previous: 'Maya Okafor' });
    await other.close();
  });
  await t.test('precompiled HTML exports and the classic playground bundle support the same API', async () => {
    const exportedPage = await chrome.page(`${server.url}/live-export.html`);
    const result = await exportedPage.eval(`(async () => {
      const p = document.querySelector('qew-player'); if (!p.player) await new Promise((ok, no) => { p.addEventListener('ready', ok, { once: true }); p.addEventListener('error', no, { once: true }); });
      p.seek(1); p.set('title', 'Export update'); return { text: p.shadowRoot.querySelector('.stage').textContent, time: p.currentTime };
    })()`);
    assert.match(result.text, /Export update/); assert.equal(result.time, 1);
    await exportedPage.close();
    const bundlePage = await chrome.page(`${server.url}/test/fixtures/includes/main.qew`);
    const bundle = await bundlePage.eval(`(async () => {
      const script = document.createElement('script'); script.src = '/packages/playground/dist/qew-playground.js'; document.head.append(script); await new Promise((ok, no) => { script.onload = ok; script.onerror = no; });
      const pg = document.createElement('qew-playground'); document.body.append(pg); await pg.load('/examples/broadcast-components.qew'); pg.seek(5); pg.set('guest.name', 'Bundle update');
      return { value: pg.get('guest.name'), text: pg.shadowRoot.querySelector('.stagebox').textContent };
    })()`);
    assert.equal(bundle.value, 'Bundle update'); assert.match(bundle.text, /Bundle update/); await bundlePage.close();
  });
  await t.test('canvas frames draw the current runtime values', async () => {
    const result = await page.eval(`(async () => {
      const { compileTimeline } = await import('/packages/core/index.js'); const { createFrameSource } = await import('/packages/runtime/painter.js');
      const source = createFrameSource(compileTimeline('size 320x180\\nduration 3s\\nvar title "AAAA"\\nat 0s\\n  text $title size 48 duration 3s'));
      try {
        await source.frame(1); const initial = source.canvas.toDataURL();
        source.player.set('title', 'ZZZZ'); await source.frame(1); const changed = source.canvas.toDataURL();
        source.player.set('title', 'AAAA'); await source.frame(1);
        return { different: initial !== changed, restored: initial === source.canvas.toDataURL() };
      } finally { source.destroy(); }
    })()`);
    assert.deepEqual(result, { different: true, restored: true });
  });
});
