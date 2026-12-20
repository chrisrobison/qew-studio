// The visual timeline editor, driven with real pointer events in headless Chrome. Every edit must land in the .qew text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromePath, serve, launch } from './chrome.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const SKIP = !chromePath() ? 'Chrome not found (set CHROME_BIN)' : false;
const SRC = `show "e"
size 320x180
duration 20s
track bg layer 0
track fx layer 3

at 2s
  text "A" on track fx duration 4s as a
after a + 1s
  text "B" on track fx duration 2s
at 12s
  video "media/intro.mp4" on track bg duration 6s from 1s fade out 1s
  fade bg to 0.2 over 2s as dim
`;

test('timeline editor', { skip: SKIP, timeout: 120_000 }, async t => {
  const server = await serve(ROOT), chrome = await launch();
  t.after(async () => { await chrome.close(); server.close(); });
  const page = await chrome.page(`${server.url}/packages/studio/index.html`);
  await page.viewport(1500, 1000);
  await page.eval(`new Promise(r => { const f = () => window.qewStudio?.player.duration ? r() : setTimeout(f, 100); f(); })`);
  await page.eval(`(() => {
    const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
    window.T = {
      $, $$,
      load(src) { $('#editor').value = src; window.qewStudio.history.reset(); window.qewStudio.editor.selected = null; window.qewStudio.compile(); },
      text: () => $('#editor').value,
      clip: label => $$('.clip').find(c => c.textContent.startsWith(label)),
      fire(type, x, y, el = window) { el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0, pointerId: 1 })); },
      // drag an element (or one of its handles) by dxSec seconds and dy pixels
      drag(el, { dx = 0, dy = 0, handle, shift = false } = {}) {
        const bar = el.closest('.bar'), pps = bar.getBoundingClientRect().width / window.qewStudio.timeline.composition.duration;
        const r = (handle ? el.querySelector('[data-h=' + handle + ']') : el).getBoundingClientRect();
        const x = handle === 'right' || handle === 'fadeover' ? r.right - 3 : handle === 'left' ? r.left + 3 : r.left + r.width / 2, y = r.top + r.height / 2;
        const target = handle ? el.querySelector('[data-h=' + handle + ']') : el;
        T.fire('pointerdown', x, y, target);
        T.fire('pointermove', x + dx * pps, y + dy);
        T.fire('pointermove', x + dx * pps, y + dy);
        T.fire('pointerup', x + dx * pps, y + dy);
      },
      barCenterY: id => { const r = $('.bar[data-track=' + id + ']').getBoundingClientRect(); return r.top + r.height / 2; },
    };
  })()`);
  const text = () => page.eval('T.text()');
  const load = src => page.eval(`T.load(${JSON.stringify(src)})`);
  const compiled = () => page.eval('JSON.stringify(window.qewStudio.timeline.clips.map(c => [c.type, c.text ?? c.source, c.track, +c.start.toFixed(3), +c.end.toFixed(3), c.props.from]))').then(JSON.parse);
  await load(SRC);

  await t.test('draws tracks top layer first, clips, and the fade event', async () => {
    assert.deepEqual(await page.eval(`T.$$('.trow .tname').map(n => n.firstChild.textContent)`), ['fx', 'bg']);
    assert.equal(await page.eval(`T.$$('.clip').length`), 3);
    assert.equal(await page.eval(`T.$$('.fadeev').length`), 1);
    assert.match(await page.eval(`T.$('#inspector').textContent`), /Composition/); // nothing selected: show settings
  });

  await t.test('click selects and shows the clip inspector with its relations', async () => {
    await page.eval(`(() => { const c = T.clip('A'); const r = c.getBoundingClientRect(); T.fire('pointerdown', r.left + 20, r.top + 8, c); T.fire('pointerup', r.left + 20, r.top + 8); })()`);
    assert.equal(await page.eval(`window.qewStudio.editor.selected`), 8);
    assert.match(await page.eval(`T.$('#inspector').textContent`), /text clip/);
    assert.equal(await page.eval(`T.$$('.clip.used').length`), 1, 'B is highlighted as depending on A');
  });

  await t.test('dragging a clip rewrites its at-time (and the clip that follows it moves along)', async () => {
    await page.eval(`T.drag(T.clip('A'), { dx: 2, shift: true })`);
    assert.match(await text(), /\nat 4s\n  text "A"/);
    const c = await compiled();
    assert.deepEqual(c.filter(x => x[2] === 'fx').map(x => [x[1], x[3], x[4]]), [['A', 4, 8], ['B', 9, 11]]);
  });

  await t.test('dragging a clip onto another track changes its track', async () => {
    await page.eval(`(() => { const c = T.clip('B'), r = c.getBoundingClientRect(); const y2 = T.barCenterY('bg'); T.fire('pointerdown', r.left + 8, r.top + 8, c); T.fire('pointermove', r.left + 8, y2); T.fire('pointermove', r.left + 8, y2); T.fire('pointerup', r.left + 8, y2); })()`);
    assert.match(await text(), /text "B" on track bg duration 2s/);
    assert.equal((await compiled()).find(x => x[1] === 'B')[2], 'bg');
  });

  await t.test('trimming the right edge sets the duration; the left edge shifts the in-point of media', async () => {
    await page.eval(`T.drag(T.clip('A'), { handle: 'right', dx: -1, shift: true })`);
    assert.match(await text(), /text "A" on track fx duration 3s/);
    await load(SRC.replace('  fade bg to 0.2 over 2s as dim\n', ''));
    await page.eval(`T.drag(T.clip('intro'), { handle: 'left', dx: 2, shift: true })`);
    assert.deepEqual((await compiled()).find(x => x[1].includes('intro')).slice(3), [14, 18, 3]);
    assert.match(await text(), /at 14s\n  video "media\/intro.mp4"[^\n]*from 3s/);
    await load(SRC);
  });

  await t.test('fade handles write fade in / out; fade events move and resize', async () => {
    await page.eval(`T.drag(T.clip('A'), { handle: 'fadein', dx: 0.5, shift: true })`);
    assert.match(await text(), /text "A"[^\n]*fade in 0\.5s/);
    await page.eval(`T.drag(T.clip('intro'), { handle: 'fadeout', dx: -1, shift: true })`);
    assert.match(await text(), /fade out 2s/);
    await page.eval(`T.drag(T.$('.fadeev'), { handle: 'fadeover', dx: 1, shift: true })`);
    assert.match(await text(), /fade bg to 0\.2 over 3s as dim/);
    await page.eval(`T.drag(T.$('.fadeev'), { dx: 1, shift: true })`);
    assert.match(await text(), /fade bg to 0\.2 over 3s as dim/);
    assert.equal(await page.eval(`window.qewStudio.timeline.clips.find(c => c.type === 'video').automation[0].start`), 13);
  });

  await t.test('inspector edits become text edits', async () => {
    await page.eval(`(() => { const c = T.clip('A'), r = c.getBoundingClientRect(); T.fire('pointerdown', r.left + 20, r.top + 8, c); T.fire('pointerup', r.left + 20, r.top + 8); })()`);
    const setField = (key, v) => page.eval(`(() => { const i = T.$('#inspector [data-key=${key}]'); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('change')); })()`);
    await setField('opacity', '0.5');
    assert.match(await text(), /text "A"[^\n]*opacity 0\.5/);
    await setField('content', 'Hello "world"');
    assert.match(await text(), /text "Hello \\"world\\""/);
    await setField('opacity', '');
    assert.doesNotMatch(await text(), /opacity 0\.5/);
    await setField('at', '5s'); // timing of A's block
    assert.match(await text(), /\nat 5s\n  text "Hello/);
    // an invalid value is reported and leaves the text alone
    const before = await text();
    await setField('opacity', '7');
    assert.equal(await text(), before);
    assert.equal(await page.eval(`T.$('#message').classList.contains('error')`), true);
  });

  await t.test('relative timing is editable', async () => {
    await page.eval(`(() => { const c = T.clip('B'), r = c.getBoundingClientRect(); T.fire('pointerdown', r.left + 5, r.top + 8, c); T.fire('pointerup', r.left + 5, r.top + 8); })()`);
    const setField = (key, v) => page.eval(`(() => { const i = T.$('#inspector [data-key=${key}]'); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('change')); })()`);
    await setField('offset', '-0.5s');
    assert.match(await text(), /after a - 0\.5s/);
    const sel = `T.$$('#inspector select').find(s => [...s.options].some(o => o.value === 'edge'))`;
    await page.eval(`(() => { const s = ${sel}; s.value = 'edge'; s.dispatchEvent(new Event('change')); })()`);
    assert.match(await text(), /at a\.end - 0\.5s/);
  });

  await t.test('split, duplicate, delete, undo and redo', async () => {
    const ONE = 'size 320x180\nduration 20s\nat 2s\n  text "A" duration 4s\n';
    await load(ONE);
    await page.eval(`window.qewStudio.player.seek(4)`);
    await page.eval(`(() => { const c = T.clip('A'), r = c.getBoundingClientRect(); T.fire('pointerdown', r.left + 5, r.top + 8, c); T.fire('pointerup', r.left + 5, r.top + 8); })()`);
    await page.eval(`[...T.$$('#tltools button')].find(b => b.textContent === 'Split').click()`);
    assert.deepEqual((await compiled()).filter(x => x[1] === 'A').map(x => [x[3], x[4]]), [[2, 4], [4, 6]]);
    await page.eval(`window.qewStudio.history.undo()`);
    assert.equal(await text(), ONE);
    await page.eval(`window.qewStudio.history.redo()`);
    assert.equal((await compiled()).filter(x => x[1] === 'A').length, 2);
    await page.eval(`window.qewStudio.history.undo()`);
    await load(SRC);
    // Delete key removes the selected clip; Ctrl+Z restores it
    await page.eval(`(() => { const c = T.clip('B'), r = c.getBoundingClientRect(); T.fire('pointerdown', r.left + 5, r.top + 8, c); T.fire('pointerup', r.left + 5, r.top + 8); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })); })()`);
    assert.doesNotMatch(await text(), /text "B"/);
    await page.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
    assert.equal(await text(), SRC);
  });

  await t.test('toolbar adds clips at the playhead; tracks can be reordered and renamed', async () => {
    await load(SRC);
    await page.eval(`window.qewStudio.player.seek(8)`);
    await page.eval(`[...T.$$('#tltools button')].find(b => b.textContent === '+ Text').click()`);
    assert.match(await text(), /at 8s\n  text "New text" on track fx duration 3s/);
    await page.eval(`[...T.$$('#tltools button')].find(b => b.textContent === '+ Track').click()`);
    assert.match(await text(), /track track1 layer 4/);
    // move bg above fx: ▲ on the bg row (the lowest row)
    await load(SRC);
    await page.eval(`T.$$('.trow')[1].querySelector('.tbtns button').click()`);
    assert.deepEqual(await page.eval(`window.qewStudio.timeline.tracks.map(t => [t.id, t.layer]).sort((a, b) => a[1] - b[1])`), [['fx', 0], ['bg', 1]]);
    await load(SRC);
    await page.eval(`(() => { T.$$('.tname')[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); const i = T.$('input.inline'); i.value = 'titles'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()`);
    assert.match(await text(), /track titles layer 3[^]*on track titles/);
    assert.doesNotMatch(await text(), /\bfx\b/);
  });

  await t.test('keyframes have source-backed inspector values, draggable markers, undo and keyboard deletion', async () => {
    const src = 'size 320x180\nduration 8s\nat 1s\n  text "Animated" duration 6s\n    animate scale\n      0s 1 # first\n      4s 2 ease-out\n';
    await load(src); await page.eval('window.qewStudio.editor.select(4)');
    assert.equal(await page.eval('T.$$(".keyframe-marker").length'), 2);
    await page.eval(`(() => { const input = T.$('[data-animation="scale"] [data-frame-value="1"]'); input.value = '3'; input.dispatchEvent(new Event('change')); })()`);
    assert.match(await text(), /4s 3 ease-out/);
    await page.eval(`(() => { const input = T.$('[data-animation="scale"] [data-frame-easing="1"]'); input.value = 'ease-in-out'; input.dispatchEvent(new Event('change')); })()`);
    assert.match(await text(), /4s 3 ease-in-out/);
    await page.eval(`(() => { const marker = T.$('.keyframe-marker[data-index="1"]'), r = marker.getBoundingClientRect(), pps = marker.parentElement.getBoundingClientRect().width / 8;
      T.fire('pointerdown', r.x + 8, r.y + 8, marker); T.fire('pointermove', r.x + 8 - pps, r.y + 8); T.fire('pointerup', r.x + 8 - pps, r.y + 8); })()`);
    assert.match(await text(), /3s 3 ease-in-out/);
    await page.eval('window.qewStudio.history.undo()'); assert.match(await text(), /4s 3 ease-in-out/);
    await page.eval('window.qewStudio.history.redo()'); assert.match(await text(), /3s 3 ease-in-out/);
    await page.eval(`window.qewStudio.editor.select(4); T.$('.keyframe-marker[data-index="1"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))`);
    assert.doesNotMatch(await text(), /ease-in-out/); assert.match(await text(), /text "Animated"/);
    await page.eval(`window.qewStudio.player.seek(3); T.$('.animation-add select').value = 'position'; T.$('.add-keyframe').click()`);
    assert.match(await text(), /animate position\n      2s 50% 50% linear/);
    await page.eval(`(() => { const e = T.$('#editor'); e.selectionStart = e.selectionEnd = e.value.indexOf('0s 1') + 2; window.qewStudio.editor.select(null); e.dispatchEvent(new MouseEvent('click')); })()`);
    assert.equal(await page.eval('window.qewStudio.editor.selected'), 4);
  });

  await t.test('caret in the source selects the clip; the editor survives every shipped example', async () => {
    await load(SRC);
    await page.eval(`(() => { const e = T.$('#editor'); e.selectionStart = e.selectionEnd = e.value.indexOf('text "B"') + 3; e.dispatchEvent(new MouseEvent('click')); })()`);
    assert.equal(await page.eval(`window.qewStudio.editor.selected`), 10);
    const names = await page.eval(`fetch('/examples/index.json').then(r => r.json()).then(l => l.map(e => e.file))`);
    for (const f of names) {
      const r = await page.eval(`(async () => { const src = await (await fetch('/examples/${f}')).text(); await window.qewStudio.setSource(src, new URL('/examples/${f}', location.href).href, '${f}');
        const clips = T.$$('.clip'); const errs = [];
        for (const c of clips.slice(0, 6)) { const r = c.getBoundingClientRect(); T.fire('pointerdown', r.left + 4, r.top + 4, c); T.fire('pointerup', r.left + 4, r.top + 4); if (!T.$('#inspector .ihead')) errs.push('no inspector'); }
        return { n: clips.length, errs }; })()`);
      assert.deepEqual(r.errs, [], f);
      assert.ok(r.n > 0, f);
    }
  });
});
