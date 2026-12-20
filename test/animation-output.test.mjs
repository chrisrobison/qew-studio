import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { compileTimeline, evaluate } from '../packages/core/index.js';
import { bundleRuntime } from '../packages/export/bundle.js';
import { buildHtml } from '../packages/export/html.js';
import { readRuntimeSource } from '../packages/export/build.js';
import { renderVideo, hasFfmpeg } from '../packages/render/render.js';
import { chromePath, serve, launch } from './chrome.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const SRC = `size 320x180
fps 10
duration 2s
var title "MOVE"
text $title duration 2s size 32 position center outline "#000" 1
  animate position
    0s 20% 50%
    2s 80% 50% ease-out
  animate scale
    0s .7
    2s 1.3 ease-in
  animate rotation
    0s -25
    2s 25 ease-in-out
  animate opacity
    0s .6
    2s 1
`;
const SKIP = !chromePath() && 'Chrome not found';

test('HTML export and classic player bundle seek to the same keyframed state', { skip: SKIP, timeout: 30_000 }, async t => {
  const server = await serve(ROOT), chrome = await launch();
  t.after(async () => { await chrome.close(); server.close(); });
  const page = await chrome.page(server.url + '/examples/embed.html');
  const timeline = compileTimeline(SRC);
  const html = buildHtml({ timeline, runtime: await bundleRuntime(readRuntimeSource) });
  const classic = `<script src="${server.url}/packages/player/dist/qew-player.js"></script><qew-player><script type="text/qew">${SRC}</script></qew-player>`;
  for (const doc of [html, classic]) {
    const states = await page.eval(`(async () => {
      const frame = document.createElement('iframe'); document.body.append(frame); frame.srcdoc = ${JSON.stringify(doc)};
      const player = await new Promise((ok,no) => { let tries = 0; const check = () => {
        const p = frame.contentDocument?.querySelector('qew-player');
        if (p?.timeline) return ok(p); if (++tries > 200) return no(new Error('iframe player did not become ready'));
        setTimeout(check, 10);
      }; check(); });
      const result = [1.5,.5,1.5].map(time => {
        player.seek(time); const el = player.player.stage.firstElementChild;
        return { left: el.style.left, top: el.style.top, transform: el.style.transform, opacity: +el.style.opacity };
      });
      player.set('title', 'LIVE'); result.push(player.player.stage.firstElementChild.textContent);
      frame.remove(); return result;
    })()`);
    for (const [i,time] of [1.5,.5,1.5].entries()) {
      const l = evaluate(timeline,time).layers[0];
      assert.equal(parseFloat(states[i].left), l.props.position.x * 3.2);
      assert.equal(parseFloat(states[i].top), 90);
      const transform = /rotate\(([-\d.]+)deg\) scale\(([-\d.]+)\)/.exec(states[i].transform);
      assert.ok(transform, states[i].transform);
      assert.ok(Math.abs(+transform[1] - l.props.rotation) < 1e-6);
      assert.ok(Math.abs(+transform[2] - l.props.scale) < 1e-6);
      assert.equal(states[i].opacity, l.opacity);
    }
    assert.deepEqual(states[0], states[2]); assert.equal(states[3], 'LIVE');
  }
});

test('browser and server video frames follow the same curves as thumbnails', { skip: SKIP || (!hasFfmpeg() && 'ffmpeg not found'), timeout: 60_000 }, async t => {
  const server = await serve(ROOT), chrome = await launch(), dir = await mkdtemp(join(tmpdir(),'qew-animation-'));
  t.after(async () => { await chrome.close(); server.close(); await rm(dir,{recursive:true,force:true}); });
  const page = await chrome.page(server.url + '/examples/embed.html');
  const data = await page.eval(`(async () => {
    const { compileTimeline } = await import('/packages/core/index.js');
    const { renderStill } = await import('/packages/runtime/painter.js');
    const { renderVideo, videoSupport } = await import('/packages/runtime/video-render.js');
    const tl = compileTimeline(${JSON.stringify(SRC)}), supported = (await videoSupport({width:320,height:180,fps:10})).webm;
    const b64 = async blob => { const bytes = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i=0;i<bytes.length;i+=8192) s+=String.fromCharCode(...bytes.subarray(i,i+8192)); return btoa(s); };
    const thumbs = await Promise.all([.5,1.5].map(async time => b64(await renderStill(tl,time))));
    const video = supported ? await b64((await renderVideo(tl,{format:'webm',audio:false})).blob) : null;
    return { thumbs, video };
  })()`);
  const nodeFile = join(dir,'node.mp4');
  await renderVideo({ source:SRC, baseDir:ROOT, output:nodeFile, audio:false, fps:10 });
  const files = [nodeFile];
  if (data.video) { const file=join(dir,'browser.webm'); await writeFile(file,Buffer.from(data.video,'base64')); files.push(file); }
  const pixels = (file,time=0) => {
    const result = spawnSync(process.env.FFMPEG_BIN || 'ffmpeg',['-v','error','-i',file,'-ss',String(time),'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-']);
    assert.equal(result.status,0,result.stderr.toString()); assert.equal(result.stdout.length,320*180*3); return result.stdout;
  };
  const diff = (a,b) => a.reduce((sum,v,i)=>sum+Math.abs(v-b[i]),0)/a.length;
  const expected=[];
  for (const [i,base64] of data.thumbs.entries()) { const file=join(dir,`thumb${i}.png`); await writeFile(file,Buffer.from(base64,'base64')); expected.push(pixels(file)); }
  assert.ok(diff(expected[0],expected[1])>2,'motion visibly changes between sample times');
  for (const file of files) for (const [i,time] of [.5,1.5].entries()) {
    const actual=pixels(file,time), error=diff(actual,expected[i]);
    assert.ok(error<2,`${file} at ${time}s: mean difference ${error}`);
    assert.ok(error<diff(actual,expected[1-i])*.5,'frame matches its own time, not the other pose');
  }
});
