// Qew render: offline video render and still frames (Node). Headless Chrome draws each frame with the very same
// renderer the web player uses (QewPlayer.renderAt), the audio is mixed offline from the same evaluator levels,
// and ffmpeg encodes both. Needs Chrome (CHROME_BIN) and ffmpeg (FFMPEG_BIN) on the machine.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { withVariableValues } from '../core/variables.js';
import { compileFile } from '../loader/node.js';
import { resolveFromDisk } from '../export/assets.js';
import { buildPresentation } from '../export/build.js';
import { chromePath, launch, serve } from './chrome.js';
import { mixdown, SAMPLE_RATE } from './audio.js';

const ffmpegBin = () => process.env.FFMPEG_BIN || 'ffmpeg';
export const hasFfmpeg = () => spawnSync(ffmpegBin(), ['-version'], { stdio: 'ignore' }).status === 0;

function need({ ffmpeg = false } = {}) {
  if (!chromePath()) throw new Error('rendering needs Chrome or Chromium (set CHROME_BIN)');
  if (ffmpeg && !hasFfmpeg()) throw new Error('rendering needs ffmpeg on the PATH (or set FFMPEG_BIN)');
}

/** Compile the script, export it to a temp site, open it in headless Chrome at the composition size. */
async function openStage(input, { seed, params, allowMissing = false, root, sources, variables } = {}) {
  const compiled = await compileFile(input, { seed, params, root, sources });
  const timeline = variables == null ? compiled.timeline : withVariableValues(compiled.timeline, variables);
  const baseDir = dirname(resolve(input));
  const { found, missing } = await resolveFromDisk(timeline, baseDir, { root });
  if (missing.length && !allowMissing) {
    throw new Error(`missing assets:\n${missing.map(m => `  ${m.source} (line ${m.lines.join(', ')}): ${m.reason}`).join('\n')}`);
  }
  const work = await mkdtemp(join(tmpdir(), 'qew-render-'));
  await buildPresentation({ input, output: join(work, 'site') + '/', controls: false, allowMissing, seed, params, root, sources, variables });
  const server = await serve(work), chrome = await launch();
  const cleanup = async () => { await chrome.close(); server.close(); await rm(work, { recursive: true, force: true }); };
  try {
    const { width, height } = timeline.composition;
    const page = await chrome.page(`${server.url}/site/index.html`);
    await page.viewport(width, height);
    await page.eval(`new Promise((ok, no) => { const el = document.querySelector('qew-player');
      const go = () => ok(true); el.player ? go() : (el.addEventListener('ready', go, { once: true }), el.addEventListener('error', e => no(new Error(e.detail?.message ?? 'load failed')), { once: true })); })`);
    const files = new Map(found.map(f => [f.source, f.abs]));
    const frame = async (t, format) => { await page.eval(`document.querySelector('qew-player').player.renderAt(${t})`); return page.screenshot({ format }); };
    return { timeline, files, work, frame, missing, close: cleanup };
  } catch (e) { await cleanup(); throw e; }
}

/**
 * Run fn(inputPath) for either a .qew file (`input`) or in-memory `source` whose media paths resolve against `baseDir`
 * (a short-lived temp file is written next to the media for the duration of the call; used by Studio's server).
 */
async function withInput({ input, source, baseDir }, fn) {
  if (source == null) return fn(input);
  if (!baseDir) throw new Error('rendering from source needs a baseDir');
  const file = join(resolve(baseDir), `.qew-render-${randomBytes(4).toString('hex')}.qew`);
  await writeFile(file, source);
  try { return await fn(file); } finally { await rm(file, { force: true }); }
}

/** Seconds at which the composition effectively ends (a `stop` shortens it). */
const endOf = tl => Math.min(tl.composition.duration, tl.composition.stopAt ?? Infinity);

/** Render one frame at time `at` (seconds) to a PNG/JPEG file. Returns { output, time, width, height }. */
export async function renderStill({ input, source, baseDir, output, at = 0, format, seed, params, allowMissing = false, root, sources, variables }) {
  need();
  return withInput({ input, source, baseDir }, async file => {
  const stage = await openStage(file, { seed, params, allowMissing, root, sources, variables });
  try {
    const { duration, width, height } = stage.timeline.composition;
    if (at < 0 || at >= duration) throw new Error(`--at ${at}s is outside the composition (0..${duration}s)`);
    const fmt = format ?? (/\.jpe?g$/i.test(output) ? 'jpeg' : 'png');
    await writeFile(output, await stage.frame(at, fmt));
    return { output, time: at, width, height };
  } finally { await stage.close(); }
  });
}

const ENCODERS = {
  '.mp4': { v: ['-c:v', 'libx264', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'], a: ['-c:a', 'aac', '-b:a', '192k'], crf: 18 },
  '.mov': { v: ['-c:v', 'libx264', '-preset', 'medium', '-pix_fmt', 'yuv420p'], a: ['-c:a', 'aac', '-b:a', '192k'], crf: 18 },
  '.m4v': { v: ['-c:v', 'libx264', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'], a: ['-c:a', 'aac', '-b:a', '192k'], crf: 18 },
  '.webm': { v: ['-c:v', 'libvpx-vp9', '-b:v', '0', '-pix_fmt', 'yuv420p', '-row-mt', '1'], a: ['-c:a', 'libopus', '-b:a', '160k'], crf: 30 },
};

/**
 * Render the composition to a video file.
 * @param {object} o
 * @param {string} o.input  .qew file
 * @param {string} o.output .mp4 | .mov | .m4v | .webm
 * @param {number} [o.fps]  default: the script's `fps`
 * @param {number} [o.crf]  quality (lower = better)
 * @param {boolean} [o.audio=true]
 * @param {string} [o.root]  refuse media that resolves outside this folder (the Studio server sets it)
 * @param {string} [o.source]   OR: Qew source text, with `baseDir` as the folder its media paths are relative to
 * @param {AbortSignal} [o.signal]  abort to cancel (rejects with an AbortError and removes the partial file)
 * @param {(p:{frame:number,frames:number,time:number})=>void} [o.onProgress]
 */
export async function renderVideo({ input, source, baseDir, output, fps, crf, audio = true, seed, params, allowMissing = false, onProgress, signal, root, sources, variables }) {
  need({ ffmpeg: true });
  return withInput({ input, source, baseDir }, file => renderVideoFile({ input: file, output, fps, crf, audio, seed, params, allowMissing, onProgress, signal, root, sources, variables }));
}

async function renderVideoFile({ input, output, fps, crf, audio, seed, params, allowMissing, onProgress, signal, root, sources, variables }) {
  const enc = ENCODERS[extname(output).toLowerCase()];
  if (!enc) throw new Error(`unsupported output '${extname(output) || output}': use ${Object.keys(ENCODERS).join(', ')}`);
  const stage = await openStage(input, { seed, params, allowMissing, root, sources, variables });
  const warnings = [];
  try {
    const tl = stage.timeline, { width, height } = tl.composition, rate = fps ?? tl.composition.fps, end = endOf(tl);
    const frames = Math.max(1, Math.round(end * rate));
    const args = ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(rate), '-c:v', 'png', '-i', '-'];
    let mix = null;
    if (audio) {
      mix = await mixdown(tl, stage.files, { duration: end });
      for (const s of mix?.silent ?? []) warnings.push(`no audio could be decoded from ${s}`);
    }
    if (mix) {
      const raw = join(stage.work, 'audio.f32'); await writeFile(raw, Buffer.from(mix.samples.buffer, mix.samples.byteOffset, mix.samples.byteLength));
      args.push('-f', 'f32le', '-ar', String(SAMPLE_RATE), '-ac', '2', '-i', raw);
    }
    args.push('-map', '0:v', ...(mix ? ['-map', '1:a'] : []), '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', ...enc.v, '-crf', String(crf ?? enc.crf), '-r', String(rate),
      ...(mix ? [...enc.a, '-t', String(end)] : []), resolve(output));
    const ff = spawn(ffmpegBin(), args, { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = ''; ff.stderr.on('data', c => { err += c; });
    const done = new Promise((ok, no) => { ff.on('error', no); ff.on('close', code => code === 0 ? ok() : no(new Error(`ffmpeg failed (${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`))); });
    done.catch(() => {}); // surfaced below; avoid an unhandled rejection while frames are still being written
    ff.stdin.on('error', () => {}); // ffmpeg exiting early shows up as the `done` rejection
    try {
      for (let i = 0; i < frames; i++) {
        if (signal?.aborted) throw Object.assign(new Error('render cancelled'), { name: 'AbortError' });
        const t = i / rate, png = await stage.frame(t, 'png');
        if (!ff.stdin.write(png)) await new Promise(r => ff.stdin.once('drain', r));
        onProgress?.({ frame: i + 1, frames, time: t });
      }
      ff.stdin.end();
    } catch (e) {
      ff.stdin.destroy(); ff.kill('SIGKILL'); // ffmpeg would otherwise wait for the rest of its input
      await done.catch(() => {}); await rm(resolve(output), { force: true });
      throw e;
    }
    await done;
    return { output: resolve(output), frames, fps: rate, duration: end, width, height, audio: !!mix, warnings: [...warnings, ...tl.warnings.map(w => `line ${w.line}: ${w.message}`)] };
  } finally { await stage.close(); }
}
