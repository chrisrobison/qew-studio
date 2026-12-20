import test from 'node:test';
import assert from 'node:assert/strict';
import { compileTimeline } from '../packages/core/index.js';
import { compileProject } from '../packages/loader/loader.js';
import { setInitialValues } from '../packages/core/edit.js';
import { withVariableValues } from '../packages/core/variables.js';
import { LiveStates, readStateDocument } from '../packages/studio/live-controls.js';
import { chromePath, serve, launch } from './chrome.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const MAIN = `show "Live controls test"
size 320x180
fps 5
duration 2s
var headline "Original"
var count 1
var enabled true
var tags
  "red"
var story
  title "Base"
include "card.qew" as card
at 0s
  text "${'${headline}'} ${'${count}'} ${'${enabled}'} ${'${tags}'} ${'${story.title}'}" on track title size 18 duration 2s
  display card as first
    param person "One"
  display card as second
    param person "Two"`;
const CARD = 'param person "Guest"\nvar name $person\nat 0s\n  text $name on track name duration 2s size 20';

test('initial defaults address expanded instances without changing their shared source or JSON literals', async () => {
  const values = { 'first.name': 'Alice # one', 'second.name': 'Bob ${literal}', story: { title: 'A # B', nested: [true, null, { amount: 7 }] } };
  const updated = setInitialValues(MAIN, values).text;
  const { timeline } = await compileProject({ name: 'main.qew', text: updated }, { read: async () => CARD });
  assert.equal(timeline.variables['first.name'].value, 'Alice # one'); assert.equal(timeline.variables['second.name'].value, 'Bob ${literal}');
  assert.deepEqual(timeline.variables.story.value, values.story);
  assert.equal(timeline.clips.find(c => c.track === 'first.name').text, 'Alice # one');
  assert.match(timeline.clips.find(c => c.track === 'title').text, /A # B/);
  const crlf = (updated + '\ninitial headline "Old" # keep this comment').replaceAll('\n', '\r\n');
  const edited = setInitialValues(crlf, { headline: 'New' }).text;
  assert.match(edited, /initial headline "New" # keep this comment/); assert.ok(!/[^\r]\n/.test(edited));
});

test('initial source defaults reject unknown names, wrong types, duplicate declarations and included-file settings', () => {
  const source = 'duration 2s\nvar title "A"\nat 0s\n  text $title duration 2s\n';
  assert.throws(() => compileTimeline(source + 'initial missing "x"'), /Line 5.*Unknown runtime variable/);
  assert.throws(() => compileTimeline(source + 'initial title 3'), /expects string/);
  assert.throws(() => compileTimeline(source + 'initial title "x"\ninitial title "y"'), /duplicate initial/);
  assert.throws(() => compileTimeline(source + 'initial title nope'), /JSON value/);
  assert.throws(() => compileTimeline(source + 'initial title 1e400'), /expects string/);
});

test('included files cannot silently redefine an entry file’s initial state', async () => {
  await assert.rejects(compileProject({ name: 'main.qew', text: 'include "bad.qew" as bad\nat 0s\n  display bad' }, {
    read: async () => 'var title "A"\ninitial title "X"\nat 0s\n  text $title duration 2s',
  }), /bad.qew: Line 2.*main file/);
});

test('output snapshots are validated, independent and carry updated bound text for both renderers', () => {
  const timeline = compileTimeline('duration 2s\nvar story\n  title "Old"\nat 0s\n  text "${story.title}" duration 2s');
  const values = { story: { title: 'Frozen' } }, snapshot = withVariableValues(timeline, values);
  values.story.title = 'Changed later';
  assert.equal(snapshot.clips[0].text, 'Frozen'); assert.equal(snapshot.variables.story.value.title, 'Frozen'); assert.equal(timeline.clips[0].text, 'Old');
  assert.throws(() => withVariableValues(timeline, { story: 'Wrong', missing: 'x' }), /expects object/);
  assert.throws(() => withVariableValues(timeline, []), /object keyed/);
});

test('named states persist as copied data, import atomically and still work when browser storage is unavailable', () => {
  const data = new Map(), storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
  const book = new LiveStates('test-project', storage), values = { title: 'Breaking', count: 3 };
  book.save('Breaking news', values); values.title = 'Changed'; assert.equal(book.get('Breaking news').title, 'Breaking');
  assert.equal(book.persist(), true);
  const reopened = new LiveStates('test-project', storage); reopened.load(); assert.deepEqual(reopened.get('Breaking news'), { title: 'Breaking', count: 3 });
  const cloned = reopened.get('Breaking news'); cloned.count = 9; assert.equal(reopened.get('Breaking news').count, 3);
  assert.throws(() => reopened.import(JSON.stringify({ format: 'qew-live-states', version: 1, states: [{ name: 'Good', values: {} }, { name: 'Good', values: {} }] })), /Duplicate/);
  assert.equal(reopened.states.has('Good'), false);
  assert.throws(() => book.save(' ', {}), /name/); assert.throws(() => readStateDocument('{"states":[]}'), /Not a Qew/);
  const unavailable = new LiveStates('session', { setItem() { throw new Error('blocked'); } }); unavailable.save('Look', { title: 'Saved in memory' });
  assert.equal(unavailable.persist(), false); assert.equal(unavailable.get('Look').title, 'Saved in memory');
});

test('Studio live controls, named states, source defaults and current-state exports', { skip: !chromePath() && 'Chrome not found', timeout: 90_000 }, async t => {
  const server = await serve(ROOT), chrome = await launch(); t.after(async () => { await chrome.close(); server.close(); });
  const page = await chrome.page(`${server.url}/packages/studio/`); await page.viewport(1500, 1100);
  const wait = condition => page.eval(`new Promise((ok, no) => { const end = Date.now() + 8000; const f = () => { if (${condition}) ok(true); else if (Date.now() > end) no(new Error('Timed out')); else setTimeout(f, 25); }; f(); })`);
  await wait('window.qewStudio?.timeline');
  await page.eval(`window.qewStudio.openProjectFiles([new File([${JSON.stringify(MAIN)}], 'main.qew'), new File([${JSON.stringify(CARD)}], 'card.qew')])`);
  await wait('window.qewStudio.player.duration === 2');
  await page.eval(`document.querySelector('#tab-live').click()`);
  await t.test('controls use declared types and component groups; invalid drafts cannot replace valid live values', async () => {
    const r = await page.eval(`(() => {
      const input = key => [...document.querySelectorAll('.live-input')].find(el => el.dataset.variable === key);
      const set = (key, value, type = 'change') => { const el = input(key); if (el.type === 'checkbox') el.checked = value; else el.value = value; el.dispatchEvent(new Event(type)); };
      set('headline', 'Live', 'input'); set('count', '4'); set('enabled', false); set('tags', '["blue", "green"]'); set('story', '{"title":"Updated", "nested":[true,null]}'); set('first.name', 'Alice', 'input');
      const values = window.qewStudio.liveValues(); set('story', '{bad');
      return { values, actual: window.qewStudio.player.variables, text: window.qewStudio.player.shadowRoot.querySelector('.stage').textContent,
        invalid: input('story').getAttribute('aria-invalid'), groups: [...document.querySelectorAll('.live-group summary')].map(el => el.textContent), source: window.qewStudio.project.get() };
    })()`);
    assert.deepEqual(r.groups, ['Show', 'first', 'second']); assert.equal(r.invalid, 'true'); assert.equal(r.source, MAIN);
    assert.equal(r.values.headline, 'Live'); assert.equal(r.values.count, 4); assert.equal(r.values.enabled, false); assert.deepEqual(r.values.tags, ['blue', 'green']);
    assert.equal(r.values['first.name'], 'Alice'); assert.equal(r.values['second.name'], 'Two'); assert.deepEqual(r.values, r.actual); assert.match(r.text, /Updated/);
    await page.eval(`const input = document.querySelector('[data-variable="story"]'); input.value = '{"title":"Updated", "nested":[true,null]}'; input.dispatchEvent(new Event('change'));`);
  });
  await t.test('saving and restoring a named state leaves the source, clock and playback intact', async () => {
    await page.eval(`document.querySelector('#live-state-name').value = 'Breaking'; document.querySelector('#live-state-save').click()`);
    const r = await page.eval(`(async () => {
      const s = window.qewStudio; s.setLiveValue('headline', 'Other'); s.player.seek(.4); await s.player.play();
      const before = s.player.currentTime; document.querySelector('#live-state-restore').click();
      return { values: s.liveValues(), before, after: s.player.currentTime, paused: s.player.paused, source: s.project.get(), saved: s.states.get('Breaking') };
    })()`);
    assert.equal(r.values.headline, 'Live'); assert.equal(r.before, r.after); assert.equal(r.paused, false); assert.equal(r.source, MAIN); assert.equal(r.saved['first.name'], 'Alice');
    await page.eval('window.qewStudio.player.pause()');
  });
  await t.test('make defaults writes instance-specific source values, preserves on-air values and participates in source undo', async () => {
    await page.eval(`window.qewStudio.openSource('card.qew'); document.querySelector('#tab-live').click(); window.qewStudio.setLiveValue('headline', 'On air'); document.querySelector('#live-state-defaults').click()`);
    await wait(`document.querySelector('.live-status').textContent.includes('source default')`);
    const r = await page.eval(`({ source: window.qewStudio.project.get(), child: window.qewStudio.project.get('card.qew'), current: window.qewStudio.liveValues().headline, defaults: window.qewStudio.timeline.variables })`);
    assert.match(r.source, /initial first.name "Alice"/); assert.match(r.source, /initial second.name "Two"/); assert.match(r.source, /initial headline "Live"/);
    assert.equal(await page.eval('window.qewStudio.activeFile'), '', 'Make defaults selects the edited main file for saving');
    assert.equal(r.child, CARD); assert.equal(r.current, 'On air'); assert.equal(r.defaults['first.name'].value, 'Alice');
    await page.eval('window.qewStudio.history.undo()'); assert.doesNotMatch(await page.eval('window.qewStudio.project.get()'), /^initial /m); assert.equal(await page.eval('window.qewStudio.liveValues().headline'), 'On air');
    await page.eval('window.qewStudio.history.redo()'); assert.match(await page.eval('window.qewStudio.project.get()'), /^initial /m);
  });
  await t.test('live output snapshots and HTML export freeze the chosen values without resetting the preview', async () => {
    const r = await page.eval(`(async () => {
      const s = window.qewStudio; s.setLiveValue('headline', 'Frozen');
      const output = await s.prepareOutput('live'); s.setLiveValue('headline', 'Later');
      const frozen = output.timeline.variables.headline.value; output.close();
      const original = HTMLAnchorElement.prototype.click; let href;
      HTMLAnchorElement.prototype.click = function() { href = this.href; };
      try {
        document.querySelector('#export-values').value = 'live'; await document.querySelector('#export-single').onclick();
        const html = await (await fetch(href)).text(); const doc = new DOMParser().parseFromString(html, 'text/html');
        const live = JSON.parse(doc.querySelector('script[type="application/qew-timeline+json"]').textContent).variables.headline.value;
        document.querySelector('#export-values').value = 'source'; await document.querySelector('#export-single').onclick();
        const sourceDoc = new DOMParser().parseFromString(await (await fetch(href)).text(), 'text/html');
        const defaults = JSON.parse(sourceDoc.querySelector('script[type="application/qew-timeline+json"]').textContent).variables.headline.value;
        return { frozen, live, defaults, preview: s.liveValues().headline };
      } finally { HTMLAnchorElement.prototype.click = original; }
    })()`);
    assert.deepEqual(r, { frozen: 'Frozen', live: 'Later', defaults: 'Live', preview: 'Later' });
  });
  await t.test('project downloads include named states and opening a folder restores them without changing its source', async () => {
    const r = await page.eval(`(async () => {
      const s = window.qewStudio, source = s.project.get(), sidecar = s.states.serialize();
      const original = HTMLAnchorElement.prototype.click; let href;
      HTMLAnchorElement.prototype.click = function() { href = this.href; };
      let zip;
      try { await document.querySelector('#save-project').onclick(); zip = new TextDecoder().decode(await (await fetch(href)).arrayBuffer()); }
      finally { HTMLAnchorElement.prototype.click = original; }
      await s.openProjectFiles([new File([source], 'main.qew'), new File([${JSON.stringify(CARD)}], 'card.qew'), new File([sidecar], 'main.states.json')]);
      return { zip, states: [...s.states.states.keys()], saved: s.states.get('Breaking'), source: s.project.get(), expectedSource: source };
    })()`);
    assert.match(r.zip, /main.states.json/); assert.match(r.zip, /qew-live-states/); assert.deepEqual(r.states, ['Breaking']); assert.equal(r.saved.headline, 'Live'); assert.equal(r.source, r.expectedSource);
  });
});
