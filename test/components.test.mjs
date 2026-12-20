import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { addDisplay, setDisplayParam } from '../packages/core/edit.js';
import { ProjectSources } from '../packages/studio/project.js';
import { COMPONENTS, loadComponent, componentPackage } from '../packages/studio/components.js';
import { chromePath, serve, launch } from './chrome.mjs';

const ROOT = new URL('..', import.meta.url).pathname;

test('Library components are actual gallery source files with valid defaults and complete portable packages', async t => {
  const server = await serve(ROOT); t.after(() => server.close());
  for (const component of COMPONENTS) {
    const bundle = await loadComponent(component, `${server.url}/examples/components/`);
    const project = new ProjectSources('duration 60s\nat 0s\n  text "Base" on track base duration 60s', `${server.url}/main.qew`);
    const plan = componentPackage(project, component, bundle);
    for (const [path, text] of plan.files) project.set(path, text);
    const first = addDisplay(project.get(), { path: plan.entry, module: component.module, start: 3, params: component.params }); project.set('', first.text);
    const second = addDisplay(project.get(), { path: plan.entry, module: component.module, start: 30, params: component.params }); project.set('', second.text);
    assert.notEqual(first.instance, second.instance);
    assert.equal((project.get().match(/^include /gm) ?? []).length, 1);
    const timeline = project.compile(); assert.deepEqual(timeline.warnings, []); assert.equal(timeline.components.length, 2);
    for (const c of timeline.clips.filter(c => c.source)) assert.ok(plan.assets.some(([path]) => path === c.source), `${component.label}: ${c.source} is included`);
    assert.equal(bundle.sources.get(''), await readFile(`${ROOT}examples/components/${component.file}`, 'utf8'));
    const again = componentPackage(project, component, bundle, plan.assets.map(([p]) => p));
    assert.notEqual(plan.entry, again.entry, 'a package never overwrites an existing component');
  }
});

test('component edits preserve CRLF and comments, unique aliases and typed parameters', () => {
  const source = '# Keep this comment\r\nduration 30s\r\ninclude "another.qew" as lowerThird\r\nat 0s\r\n  text "Hello" duration 2s\r\n';
  const result = addDisplay(source, { path: 'components/card.qew', module: 'lowerThird', start: 5, params: { person: 'A "quoted" name', hold: { $time: '6s' }, speed: 200 } });
  assert.ok(result.text.startsWith('# Keep this comment\r\n'));
  assert.match(result.text, /include "components\/card.qew" as lowerThird2/);
  assert.match(result.text, /param person "A \\"quoted\\" name"/);
  assert.match(result.text, /param hold 6s/); assert.ok(!/[^\r]\n/.test(result.text));
  const edited = setDisplayParam(result.text, result.line, 'person', '"Changed"');
  assert.match(edited.text, /param person "Changed"/);
  assert.throws(() => addDisplay(source, { path: 'x.qew', params: { invalid: {} } }), /scalar value or time/);
});

test('component shelf: insertion, unique instances, parameter edits, shared sources, undo and project export', { skip: !chromePath() && 'Chrome not found', timeout: 60_000 }, async t => {
  const server = await serve(ROOT), chrome = await launch();
  t.after(async () => { await chrome.close(); server.close(); });
  const page = await chrome.page(`${server.url}/packages/studio/index.html`); await page.viewport(1500, 1000);
  const wait = expr => page.eval(`new Promise((ok, no) => { const end = Date.now() + 8000; const f = () => { if (${expr}) ok(true); else if (Date.now() > end) no(new Error('Timed out')); else setTimeout(f, 25); }; f(); })`);
  await wait('window.qewStudio?.timeline');
  await page.eval(`document.querySelector('#tab-library').click(); document.querySelector('.chip[data-f=component]').click()`);
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('.ltile:not([hidden])')).map(el => el.dataset.id)`), COMPONENTS.map(c => c.id));
  await page.eval(`window.qewStudio.setSource('size 1920x1080\\nduration 40s\\nat 0s\\n  text "Background" on track base duration 40s', location.origin + '/test-project/main.qew')`);
  await t.test('click inserts component sources and assets at the playhead and exposes its parameters', async () => {
    await page.eval(`window.qewStudio.player.seek(3); document.querySelector('[data-id="component:lower-third"]').focus(); document.querySelector('[data-id="component:lower-third"] .ladd').click()`);
    await wait('window.qewStudio.timeline.components?.length === 1');
    const r = await page.eval(`({ source: document.querySelector('#editor').value, files: [...window.qewStudio.project.sources.keys()], component: window.qewStudio.timeline.components[0], inputs: [...document.querySelectorAll('#inspector input')].map(e => e.value) })`);
    assert.equal(await page.eval('document.activeElement.dataset.id'), 'component:lower-third', 'inserting a component keeps the keyboard focus on its tile');
    assert.equal(r.component.start, 3); assert.match(r.source, /include "components\/lower-third\/source\/lower-third.qew"/);
    assert.ok(r.files.includes('components/lower-third/source/lower-third.qew')); assert.ok(r.inputs.includes('"Name Surname"'));
  });
  await t.test('a real Library drop inserts another instance and reuses its source file', async () => {
    await page.eval(`(() => {
      const bar = document.querySelector('.bar[data-track=base]'), r = bar.getBoundingClientRect(), dt = new DataTransfer(); dt.setData('application/x-qew-asset', JSON.stringify({ id: 'component:lower-third' }));
      bar.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + r.width * .5, clientY: r.top + 8, shiftKey: true }));
    })()`);
    await wait('window.qewStudio.timeline.components.length === 2');
    const r = await page.eval(`({ includes: (document.querySelector('#editor').value.match(/^include /gm) || []).length, names: window.qewStudio.timeline.components.map(c => c.name), starts: window.qewStudio.timeline.components.map(c => c.start), files: window.qewStudio.project.sources.size })`);
    assert.equal(r.includes, 1); assert.equal(new Set(r.names).size, 2); assert.equal(r.files, 2); assert.ok(Math.abs(r.starts[1] - 20) < .1);
    await page.eval('window.qewStudio.history.undo()'); assert.equal(await page.eval('window.qewStudio.timeline.components.length'), 1);
    await page.eval('window.qewStudio.history.redo()'); assert.equal(await page.eval('window.qewStudio.timeline.components.length'), 2);
  });
  await t.test('instance parameters stay independent and project tiles reuse edited shared sources', async () => {
    const result = await page.eval(`(async () => {
      const s = window.qewStudio, first = s.timeline.components[0]; s.editor.select(first.line);
      const row = [...document.querySelectorAll('#inspector .frow')].find(el => el.querySelector('span')?.textContent === 'person');
      const input = row.querySelector('input'); input.value = '"Updated Guest"'; input.dispatchEvent(new Event('change'));
      const values = s.timeline.components.map(c => s.timeline.variables[c.name + '.name'].value);
      s.openSource(first.file); const editor = document.querySelector('#editor');
      editor.value = editor.value.replace('color "#f1d9aa"', 'color "#00ff99"'); await s.compile(); s.openSource();
      const tile = s.library.get('component-project:' + first.file); const added = await s.addComponent(tile, { start: 30 });
      return { added, values, files: s.project.sources.size, colors: s.timeline.clips.filter(c => c.track.endsWith('.role')).map(c => c.props.color), count: s.timeline.components.length };
    })()`);
    assert.equal(result.added, true); assert.deepEqual(result.values, ['Updated Guest', 'Name Surname']);
    assert.equal(result.files, 2); assert.equal(result.count, 3); assert.deepEqual(result.colors, ['#00ff99', '#00ff99', '#00ff99']);
  });
  await t.test('component sources and media travel with the project ZIP', async () => {
    const r = await page.eval(`(async () => {
      const original = HTMLAnchorElement.prototype.click; let got;
      HTMLAnchorElement.prototype.click = function() { got = { name: this.download, href: this.href }; };
      try { await document.querySelector('#save-project').onclick(); return { name: got.name, text: new TextDecoder().decode(await (await fetch(got.href)).arrayBuffer()) }; }
      finally { HTMLAnchorElement.prototype.click = original; }
    })()`);
    assert.match(r.name, /project.zip$/); assert.match(r.text, /components\/lower-third\/source\/lower-third.qew/); assert.match(r.text, /components\/lower-third\/media\/solid-navy.png/);
  });
});
