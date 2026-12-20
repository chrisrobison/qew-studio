import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileFile } from '../packages/loader/node.js';
import { compileProject, fetchReader } from '../packages/loader/loader.js';
import { ProjectSources, componentView, sourceRelativePath } from '../packages/studio/project.js';
import { moveNode, setDisplayParam } from '../packages/core/edit.js';
import { startStudio } from '../packages/studio/server.js';
import { chromePath, serve, launch } from './chrome.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const FIXTURE = 'test/fixtures/includes/';
const SRC = await readFile(`${ROOT}${FIXTURE}main.qew`, 'utf8');
const files = {
  'overlays/card.qew': await readFile(`${ROOT}${FIXTURE}overlays/card.qew`, 'utf8'),
  'overlays/badge.qew': await readFile(`${ROOT}${FIXTURE}overlays/badge.qew`, 'utf8'),
};

test('components retain ancestry, source ownership and parent-clock bounds; local views isolate instances', async () => {
  const { timeline } = await compileFile(`${ROOT}${FIXTURE}main.qew`);
  assert.deepEqual(timeline.components.map(c => [c.name, c.start, c.end]), [
    ['first', 3, 8], ['first.bug', 5, 7], ['second', 12, 17], ['second.bug', 14, 16],
  ]);
  const first = timeline.components[0], nested = timeline.components[1];
  assert.equal(nested.parent, first.id);
  assert.equal(nested.ownerFile, 'overlays/card.qew');
  assert.deepEqual(timeline.clips.find(c => c.track === 'first.bug.live').components, [first.id, nested.id]);
  const local = componentView(timeline, first.id);
  assert.deepEqual(local.clips.map(c => [c.text, c.start, c.end, c.track]), [['First', 1, 5, 'title'], ['LIVE', 2, 4, 'bug.live']]);
  assert.equal(local.clips[0].file, undefined);
  assert.deepEqual(local.components.map(c => [c.name, c.parent, c.start]), [['first.bug', null, 2]]);
});

test('source buffers update all instances and can restore a complete project; instance edits leave shared files intact', () => {
  const p = new ProjectSources(SRC, 'https://example.test/main.qew');
  for (const [file, text] of Object.entries(files)) p.set(file, text);
  const before = p.snapshot();
  p.set('overlays/card.qew', files['overlays/card.qew'].replace('duration 4s', 'duration 6s'));
  assert.deepEqual(p.compile().clips.filter(c => c.text !== 'LIVE').map(c => c.end - c.start), [6, 6]);
  p.restore(before);
  p.set('', moveNode(p.get(), 6, 2).text);
  p.set('', setDisplayParam(p.get(), 6, 'label', '"Changed"').text);
  assert.deepEqual(p.compile().clips.filter(c => c.text !== 'LIVE').map(c => [c.text, c.start]), [['Changed', 6], ['Second', 13]]);
  assert.equal(p.get('overlays/card.qew'), files['overlays/card.qew']);
});

test('browser reader refuses foreign includes and unsafe protocols before fetching', async () => {
  let calls = 0;
  const read = fetchReader('https://example.test/show/main.qew', async () => { calls++; return { ok: true, text: async () => '' }; });
  await assert.rejects(read('https://other.test/x.qew'), /another origin/);
  await assert.rejects(read('javascript:alert(1)'), /another origin/);
  assert.equal(calls, 0);
  await assert.rejects(compileProject({ name: 'main.qew', text: 'include "./main.qew"' }, { read }), /circular include/);
  assert.equal(calls, 0);
});

test('absolute same-origin includes keep their directory for nested includes and media', async () => {
  const { timeline } = await compileProject({ name: 'main.qew', text: 'duration 5s\ninclude "/shared/card.qew" as card\nat 0s\n  display card' }, {
    read: async path => ({ '/shared/card.qew': 'include "badge.qew" as badge\nat 0s\n  display badge', '/shared/badge.qew': 'at 0s\n  image "tile.png" duration 2s' })[path],
  });
  assert.equal(timeline.clips[0].source, '/shared/tile.png');
  assert.equal(sourceRelativePath('overlays/tile.png', 'overlays/card.qew'), 'tile.png');
  assert.equal(sourceRelativePath('media/photo.jpg', 'overlays/card.qew'), '../media/photo.jpg');
});

test('Node source overlays are used without writing files and cannot escape the project root', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'qew-overlay-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const main = join(dir, 'main.qew');
  await writeFile(main, 'duration 5s\ninclude "child.qew" as child\nat 0s\n  display child');
  const sources = { 'child.qew': 'at 0s\n  text "Edited" duration 2s' };
  assert.equal((await compileFile(main, { sources })).timeline.clips[0].text, 'Edited');
  await assert.rejects(compileFile(main, { sources: { '../outside.qew': '' } }), /outside the project root/);
  await symlink(tmpdir(), join(dir, 'escape'));
  await assert.rejects(compileFile(main, { sources: { 'escape/child.qew': '' } }), /outside the project root/);
});

test('server thumbnails compile edited include buffers, including files that only exist in the browser', { skip: !chromePath() && 'Chrome not found', timeout: 30_000 }, async t => {
  const server = await startStudio({ root: ROOT });
  t.after(() => server.close());
  const source = 'size 64x64\nduration 3s\ninclude "browser-only.qew" as child\nat 0s\n  display child';
  const res = await fetch(`${server.url}/api/thumb`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    source, base: '/', at: 1, sources: { 'browser-only.qew': 'at 0s\n  text "EDITED" duration 3s size 12' },
  }) });
  assert.equal(res.status, 200, res.status === 200 ? '' : await res.text());
  assert.equal(res.headers.get('content-type'), 'image/png');
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 4)], [137, 80, 78, 71]);
});

test('repeated component instances retain distinct expansion identities and nested ancestry', async () => {
  const result = await compileProject({ name: 'main.qew', text: 'duration 15s\ninclude "overlays/card.qew" as card\nevery 6s\n  display card' }, { read: async p => files[p] });
  const groups = result.timeline.components.filter(c => !c.parent);
  assert.deepEqual(groups.map(c => c.start), [0, 6, 12]);
  assert.equal(new Set(groups.map(c => c.id)).size, 3);
  for (const group of groups) assert.ok(result.timeline.clips.some(c => c.components.includes(group.id)));
});

test('browser includes: player, bundle, playground, Studio hierarchy, edits, undo and project export', { skip: !chromePath() && 'Chrome not found', timeout: 90_000 }, async t => {
  const server = await serve(ROOT, { handler: (req, res) => {
    if (req.url === '/slow-child.qew') {
      setTimeout(() => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('at 0s\n  text "Old" duration 2s'); }, 200);
      return true;
    }
    return false;
  } }), chrome = await launch();
  t.after(async () => { await chrome.close(); server.close(); });
  const page = await chrome.page(`${server.url}/packages/studio/index.html`);
  const wait = expr => page.eval(`new Promise((ok, no) => { const end = Date.now() + 8000; const tick = () => { if (${expr}) ok(true); else if (Date.now() > end) no(new Error('Timed out: ' + ${JSON.stringify(expr)})); else setTimeout(tick, 25); }; tick(); })`);
  await wait('window.qewStudio?.timeline');
  await t.test('player loads nested includes before ready and resolves inline includes against baseUrl', async () => {
    const r = await page.eval(`(async () => {
      const p = document.createElement('qew-player'); document.body.append(p);
      let ready = 0; p.addEventListener('ready', () => ready++);
      await p.load('/${FIXTURE}main.qew');
      const names = p.timeline.clips.map(c => c.text); p.seek(4);
      const text = p.shadowRoot.querySelector('.stage').textContent;
      p.baseUrl = new URL('/${FIXTURE}main.qew', location.href).href;
      await p.load({ source: ${JSON.stringify(SRC)} });
      const r = { ready, names, text, components: p.timeline.components.length }; p.remove(); return r;
    })()`);
    assert.equal(r.ready, 2); assert.deepEqual(r.names, ['First', 'LIVE', 'Second', 'LIVE']); assert.match(r.text, /First/); assert.equal(r.components, 4);
  });
  await t.test('Studio expands groups and edits the shared file in local time with project-wide undo', async () => {
    await page.eval(`window.qewStudio.setSource(${JSON.stringify(SRC)}, new URL('/${FIXTURE}main.qew', location.href).href)`);
    assert.equal(await page.eval(`document.querySelectorAll('.component-row').length`), 2);
    assert.equal(await page.eval(`document.querySelectorAll('.external-clip').length`), 0);
    await page.eval(`document.querySelector('.component-toggle').click()`);
    assert.equal(await page.eval(`document.querySelectorAll('.component-row').length`), 3);
    assert.equal(await page.eval(`document.querySelectorAll('.external-clip').length`), 1);
    await page.eval(`document.querySelector('.external-clip').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))`);
    assert.equal(await page.eval(`window.qewStudio.activeFile`), 'overlays/card.qew');
    await page.eval(`(() => { const s = window.qewStudio; s.editor.select(4); const input = document.querySelector('[data-key=duration]'); input.value = '6s'; input.dispatchEvent(new Event('change')); })()`);
    assert.deepEqual(await page.eval(`window.qewStudio.timeline.clips.filter(c => c.text !== 'LIVE').map(c => c.end - c.start)`), [6, 6]);
    await page.eval('window.qewStudio.history.undo()');
    assert.deepEqual(await page.eval(`window.qewStudio.timeline.clips.filter(c => c.text !== 'LIVE').map(c => c.end - c.start)`), [4, 4]);
    await page.eval('window.qewStudio.history.redo()');
    assert.deepEqual(await page.eval(`window.qewStudio.timeline.clips.filter(c => c.text !== 'LIVE').map(c => c.end - c.start)`), [6, 6]);
    await page.eval(`document.querySelector('#parent-source').click()`);
    assert.equal(await page.eval('window.qewStudio.activeFile'), '');
    await page.eval(`window.qewStudio.editor.select(6); document.querySelector('.component-params input[aria-label="Parameter name"]').value = 'label'; document.querySelector('.component-params input[aria-label="Parameter value"]').value = '"Updated"'; document.querySelector('.component-params button').click()`);
    assert.equal(await page.eval(`window.qewStudio.timeline.clips.find(c => c.track === 'first.title').text`), 'Updated');
    const zip = await page.eval(`(async () => {
      const orig = HTMLAnchorElement.prototype.click; let got;
      HTMLAnchorElement.prototype.click = function() { got = { href: this.href, name: this.download }; };
      try { await document.querySelector('#save-project').onclick(); const bytes = new Uint8Array(await (await fetch(got.href)).arrayBuffer()); return { name: got.name, text: new TextDecoder().decode(bytes) }; }
      finally { HTMLAnchorElement.prototype.click = orig; }
    })()`);
    assert.match(zip.name, /project.zip$/); assert.match(zip.text, /overlays\/card.qew/); assert.match(zip.text, /duration 6s/); assert.match(zip.text, /Updated/);
  });
  await t.test('playground and classic player bundle load includes', async () => {
    const r = await page.eval(`(async () => {
      await import('/packages/playground/qew-playground.js');
      const pg = document.createElement('qew-playground'); pg.setAttribute('editable', ''); document.body.append(pg);
      await pg.load('/${FIXTURE}main.qew'); const count = pg.timeline.clips.length; pg.remove(); return count;
    })()`);
    assert.equal(r, 4);
    const bundlePage = await chrome.page(`${server.url}/test/fixtures/includes/main.qew`);
    const bundle = await bundlePage.eval(`(async () => {
      const s = document.createElement('script'); s.src = '/packages/player/dist/qew-player.js'; document.head.append(s); await new Promise((ok, no) => { s.onload = ok; s.onerror = no; });
      const p = document.createElement('qew-player'); document.body.append(p); await p.load('/${FIXTURE}main.qew'); return p.timeline.clips.map(c => c.text);
    })()`);
    assert.deepEqual(bundle, ['First', 'LIVE', 'Second', 'LIVE']); await bundlePage.close();
  });
  await t.test('a newer player load wins over an unfinished include fetch', async () => {
    const r = await page.eval(`(async () => {
      const p = document.createElement('qew-player'); document.body.append(p); let ready = 0;
      p.addEventListener('ready', () => ready++);
      const old = p.load({ source: 'include "/slow-child.qew" as child\\nat 0s\\n  display child' });
      await new Promise(r => setTimeout(r, 30));
      await p.load({ source: 'at 0s\\n  text "New" duration 2s' }); await old;
      const r = { text: p.timeline.clips[0].text, ready }; p.remove(); return r;
    })()`);
    assert.deepEqual(r, { text: 'New', ready: 1 });
  });
  await t.test('folder import preserves source and media paths and saves the active included file', async () => {
    const result = await page.eval(`(async () => {
      const s = window.qewStudio;
      const make = (path, text, type = 'text/plain') => { const f = new File([text], path.split('/').pop(), { type }); Object.defineProperty(f, 'webkitRelativePath', { value: 'project/' + path }); return f; };
      await s.openProjectFiles([
        make('main.qew', ${JSON.stringify(SRC)}),
        make('overlays/card.qew', ${JSON.stringify(files['overlays/card.qew'])} + '\\nat 0s\\n  image "tile.svg" on track bg duration 5s'),
        make('overlays/badge.qew', ${JSON.stringify(files['overlays/badge.qew'])}),
        make('overlays/tile.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><path fill="red" d="M0 0h1v1H0z"/></svg>', 'image/svg+xml'),
      ]);
      s.openSource('overlays/card.qew');
      const orig = HTMLAnchorElement.prototype.click; let name;
      HTMLAnchorElement.prototype.click = function() { name = this.download; };
      try { document.querySelector('#save').click(); } finally { HTMLAnchorElement.prototype.click = orig; }
      return { name, files: [...s.project.sources.keys()], media: s.timeline.clips.filter(c => c.type === 'image').map(c => c.source), note: document.querySelector('#source-note').textContent };
    })()`);
    assert.equal(result.name, 'card.qew');
    assert.deepEqual(result.files, ['', 'overlays/card.qew', 'overlays/badge.qew']);
    assert.deepEqual(result.media, ['overlays/tile.svg', 'overlays/tile.svg']);
    assert.match(result.note, /all instances/);
  });
  await t.test('included-file failures carry source file and line', async () => {
    const r = await page.eval(`(async () => {
      const p = document.createElement('qew-player'); document.body.append(p); let error; p.addEventListener('error', e => error = e.detail);
      try { await p.load({ source: 'include "missing.qew" as nope\\nat 0s\\n  display nope' }); } catch {}
      p.remove(); return error;
    })()`);
    assert.equal(r.fatal, true); assert.equal(r.line, 1); assert.match(r.message, /include chain/);
  });
});
