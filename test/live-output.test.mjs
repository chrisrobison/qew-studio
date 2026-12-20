import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { startStudio } from '../packages/studio/server.js';
import { hasFfmpeg } from '../packages/render/render.js';
import { chromePath, launch } from './chrome.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const SOURCE = 'show "Live output"\nsize 320x180\nfps 5\nduration 1s\nvar title "AAAA"\nat 0s\n  text $title duration 1s size 64';
const SKIP = !chromePath() ? 'Chrome not found' : !hasFfmpeg() ? 'ffmpeg not found' : false;
const pixels = path => {
  const result = spawnSync(process.env.FFMPEG_BIN || 'ffmpeg', ['-v', 'error', '-i', path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  assert.equal(result.status, 0, result.stderr.toString()); assert.equal(result.stdout.length, 320 * 180 * 3); return result.stdout;
};
const difference = (a, b) => a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;

test('current live values reach server thumbnails, server videos and browser videos without changing the source', { skip: SKIP, timeout: 120_000 }, async t => {
  const server = await startStudio({ root: ROOT }), chrome = await launch(), dir = await mkdtemp(join(tmpdir(), 'qew-live-output-'));
  t.after(async () => { await chrome.close(); await server.close(); await rm(dir, { recursive: true, force: true }); });
  const post = (path, body) => fetch(server.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const thumb = async (source, variables) => {
    const res = await post('/api/thumb', { source, variables, base: '/test/fixtures/includes/', at: .4 });
    assert.equal(res.status, 200, res.status === 200 ? '' : await res.text()); return Buffer.from(await res.arrayBuffer());
  };
  const defaults = await thumb(SOURCE), live = await thumb(SOURCE, { title: 'ZZZZ' }), explicit = await thumb(SOURCE + '\ninitial title "ZZZZ"');
  assert.notDeepEqual(live, defaults); assert.deepEqual(live, explicit, 'a live snapshot matches source initial values exactly');
  const defaultsFile = join(dir, 'defaults.png'), liveFile = join(dir, 'live.png');
  await writeFile(defaultsFile, defaults); await writeFile(liveFile, live);
  const expected = pixels(liveFile), original = pixels(defaultsFile);
  const bad = await post('/api/thumb', { source: SOURCE, variables: { missing: 'x' }, base: '/test/fixtures/includes/', at: .4 });
  assert.equal(bad.status, 422); assert.match(await bad.text(), /Unknown runtime variable/);

  await t.test('server video uses the same captured values as its thumbnail', async () => {
    const response = await post('/api/render', { source: SOURCE, variables: { title: 'ZZZZ' }, base: '/test/fixtures/includes/', format: 'webm', fps: 5, audio: false });
    assert.equal(response.status, 200); const messages = (await response.text()).trim().split('\n').map(JSON.parse);
    assert.ok(!messages.some(m => m.type === 'error'), JSON.stringify(messages));
    const done = messages.find(m => m.type === 'done'); assert.ok(done);
    const file = join(dir, 'server.webm'); await writeFile(file, Buffer.from(await (await fetch(server.url + done.url)).arrayBuffer()));
    const frame = pixels(file); assert.ok(difference(frame, expected) < 3); assert.ok(difference(frame, expected) < difference(frame, original) * .5);
  });

  await t.test('Studio browser render offers current values and source defaults, preserving the current preview', async () => {
    const page = await chrome.page(`${server.url}/packages/studio/`); await page.viewport(1400, 1000);
    await page.eval('new Promise(r => { const f = () => window.qewStudio?.server && window.qewStudio.timeline ? r() : setTimeout(f, 30); f(); })');
    await page.eval(`window.qewStudio.setSource(${JSON.stringify(SOURCE)}, location.origin + '/test/fixtures/includes/main.qew')`);
    await page.eval(`window.qewStudio.setLiveValue('title', 'ZZZZ')`);
    const render = mode => page.eval(`(async () => {
      window.qewStudio.setLiveValue('title', 'ZZZZ');
      await document.querySelector('#render').onclick();
      document.querySelector('#render-engine').value = 'browser'; document.querySelector('#render-format').value = 'webm';
      document.querySelector('#render-values').value = '${mode}'; document.querySelector('#render-fps').value = '5'; document.querySelector('#render-audio').checked = false;
      let changedDuringRender = false;
      const observer = new MutationObserver(() => {
        if (!changedDuringRender && document.querySelector('#render-result').textContent.includes('Rendering frame')) {
          changedDuringRender = true; window.qewStudio.setLiveValue('title', 'BBBB');
        }
      });
      observer.observe(document.querySelector('#render-result'), { childList: true, subtree: true });
      await document.querySelector('#render-go').onclick(); observer.disconnect();
      const link = document.querySelector('#render-save'); if (link.hidden) throw new Error(document.querySelector('#render-result').textContent);
      const bytes = new Uint8Array(await (await fetch(link.href)).arrayBuffer()); let binary = ''; for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      document.querySelector('#renderdlg').close(); return { changedDuringRender, data: btoa(binary), value: window.qewStudio.liveValues().title, source: window.qewStudio.project.get() };
    })()`);
    const a = await render('live'), b = await render('source');
    assert.equal(a.changedDuringRender, true); assert.equal(b.changedDuringRender, true);
    assert.equal(a.value, 'BBBB'); assert.equal(b.value, 'BBBB'); assert.equal(a.source, SOURCE); assert.equal(b.source, SOURCE);
    const liveVideo = join(dir, 'browser-live.webm'), sourceVideo = join(dir, 'browser-source.webm');
    await writeFile(liveVideo, Buffer.from(a.data, 'base64')); await writeFile(sourceVideo, Buffer.from(b.data, 'base64'));
    const liveFrame = pixels(liveVideo), sourceFrame = pixels(sourceVideo);
    assert.ok(difference(liveFrame, expected) < 3); assert.ok(difference(liveFrame, expected) < difference(liveFrame, original) * .5);
    assert.ok(difference(sourceFrame, original) < 3); assert.ok(difference(sourceFrame, original) < difference(sourceFrame, expected) * .5);
  });
});
