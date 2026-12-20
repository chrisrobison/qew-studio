// Parity: the canvas painter (file renders, thumbnails) must match the DOM player (what you see in the browser).
// Each case is rendered both ways in headless Chrome and compared pixel by pixel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderStill as domStill } from '../packages/render/render.js';
import { chromePath, serve, launch } from './chrome.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const SKIP = chromePath() ? false : 'Chrome not found (set CHROME_BIN)';
const HEAD = 'show "p"\nsize 640x360\nfps 10\nduration 6s\n';

const CASES = {
  'animated media keeps its static origin while moving, rotating and scaling': { at: 1, src: 'image "media/photo-1.jpg" width 220 height 140 position top-left\n  animate position\n    0s 20% 30%\n    2s 60% 55% ease-out\n  animate scale\n    0s .5\n    2s 1.5 ease-in\n  animate rotation\n    0s -30\n    2s 50 ease-in-out\n  animate opacity\n    0s .4\n    2s 1' },
  'full-frame motion moves the fitted box': { at: 1, src: 'image "media/photo-1.jpg" fit contain position top\n  animate position\n    0s 40% 40%\n    2s 60% 60%\n  animate scale\n    0s .6\n    2s 1\n  animate rotation\n    0s 0\n    2s 30', tol: 2 },
  'animated multiline text with opacity and fade': { at: .5, src: 'text "Motion\\nSecond line" size 46 fade in 1s\n  animate position\n    0s 30% 50%\n    2s 70% 50% ease-in-out\n  animate scale\n    0s .8\n    2s 1.2\n  animate rotation\n    0s -15\n    2s 15\n  animate opacity\n    0s .5\n    2s 1', tol: 2 },
  'long offscreen text is composed before rotation': { at: 1, src: 'text "ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOPQRSTUVWXYZ" position right size 48 outline "#333" 2\n  animate position\n    0s 100% 50%\n    2s 100% 50%\n  animate rotation\n    0s 0\n    2s 100\n  animate scale\n    0s .4\n    2s .4', tol: 2 },
  'scrolling text accepts scale and rotation': { at: 4, src: 'text "Moving scrolling text" scroll 140 position bottom size 44 scale .8 rotation -8', tol: 2 },
  // looser: a soft-wrapped centred line differs from the DOM by sub-pixel glyph advances (everything else is near-identical)
  'centred multi-line text with shadow': { tol: 3.2, at: 1, src: 'at 0s\n  image "media/bg-deck.jpg" on track bg fit cover\n  text "Line one\\nA second, somewhat longer line" size 44 color "#f1d9aa"' },
  'outlined italic right-anchored serif text': { at: 1, src: 'at 0s\n  image "media/bg-lobby.jpg" on track bg fit cover\n  text "Right side" position bottom-right size 56 font "Georgia" weight 300 italic outline "#000000" 3' },
  'long text wraps at 90% of the frame': { at: 1, src: 'at 0s\n  image "media/bg-cafe.jpg" on track bg fit cover\n  text "The quick brown fox jumps over the lazy dog while the band plays on and on" size 48 position top', tol: 2 },
  'free-positioned text, bold colour': { at: 1, src: 'at 0s\n  image "media/bg-launch.jpg" on track bg fit cover\n  text "Slide 3 / 5" position 25% 70% size 40 weight bold color "#7fc4f2"' },
  'images: cover, contain, width-only, percent box': { at: 1, src: 'at 0s\n  image "media/photo-1.jpg" on track bg fit cover\n  image "media/logo.png" on track a position top-left width 80\n  image "media/photo-3.jpg" on track b position bottom-right width 40% height 30% fit cover\n  image "media/logo.png" on track c position 50% 50% height 60 opacity 0.6' },
  'video with in-point and a half-opaque crossfade': { at: 3.5, src: 'at 0s\n  video "media/intro.mp4" on track v duration 6s\nat 3s\n  video "media/scene2.mp4" on track v from 1s crossfade 1s', tol: 2 },
  'declared track layers decide stacking': { at: 2, src: 'track top layer 9\ntrack low layer 1\nat 0s\n  text "TOP" on track top size 120 color "#ff5555" position 45% 50%\nat 1s\n  text "LOW" on track low size 120 color "#5555ff" position 55% 50%' },
  'fades give partial opacity': { at: 0.5, src: 'at 0s\n  image "media/photo-2.jpg" on track bg fit cover\n  text "Fading in" size 60 fade in 1s' },
};

// Compare two PNGs in the page: mean absolute difference (0-255) and the share of pixels that differ visibly.
const DIFF = `async (aUrl, bUrl) => {
  const load = async u => { const b = await createImageBitmap(await (await fetch(u)).blob()); const c = new OffscreenCanvas(b.width, b.height); const x = c.getContext('2d'); x.drawImage(b, 0, 0); return x.getImageData(0, 0, b.width, b.height); };
  const [a, b] = await Promise.all([load(aUrl), load(bUrl)]);
  if (a.width !== b.width || a.height !== b.height) return { size: [a.width, a.height, b.width, b.height] };
  let sum = 0, bad = 0, n = a.width * a.height;
  for (let i = 0; i < a.data.length; i += 4) { let m = 0; for (let k = 0; k < 3; k++) { const d = Math.abs(a.data[i + k] - b.data[i + k]); sum += d; m = Math.max(m, d); } if (m > 48) bad++; }
  return { mean: sum / (n * 3), bad: bad / n };
}`;

test('canvas painter matches the DOM player', { skip: SKIP, timeout: 240_000 }, async t => {
  const server = await serve(ROOT), chrome = await launch();
  t.after(async () => { await chrome.close(); server.close(); });
  const page = await chrome.page(`${server.url}/examples/embed.html`);
  const dir = await mkdtemp(join(tmpdir(), 'qew-parity-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const results = {};
  for (const [name, c] of Object.entries(CASES)) {
    await t.test(name, async () => {
      const source = HEAD + c.src, out = join(dir, 'dom.png');
      await domStill({ source, baseDir: join(ROOT, 'examples'), output: out, at: c.at });
      const dom = (await readFile(out)).toString('base64');
      const r = await page.eval(`(async () => {
        const { compileTimeline } = await import('/packages/core/index.js');
        const { renderStill } = await import('/packages/runtime/painter.js');
        const blob = await renderStill(compileTimeline(${JSON.stringify(source)}), ${c.at}, { baseUrl: location.origin + '/examples/' });
        const url = URL.createObjectURL(blob);
        return (${DIFF})(url, 'data:image/png;base64,${dom}');
      })()`);
      results[name] = r;
      assert.ok(!r.size, `size mismatch ${r.size}`);
      assert.ok(r.mean < (c.tol ?? 1) && r.bad < (c.tol ? 0.03 : 0.01), `${name}: mean ${r.mean?.toFixed(2)}, ${(r.bad * 100).toFixed(2)}% pixels differ`);
    });
  }
  if (process.env.PARITY_LOG) console.log(JSON.stringify(results, null, 1));
});
