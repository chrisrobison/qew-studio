// Qew export, Node driver: .qew file -> HTML presentation on disk (embedded or directory mode).
import { readFile, writeFile, mkdir, copyFile, stat } from 'node:fs/promises';
import { dirname, basename, extname, join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withVariableValues } from '../core/variables.js';
import { compileFile } from '../loader/node.js';
import { resolveFromDisk, rewriteSources, assetPaths } from './assets.js';
import { bundleRuntime } from './bundle.js';
import { buildHtml } from './html.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const readRuntimeSource = rel => readFile(join(ROOT, rel), 'utf8');

/**
 * @returns {Promise<{html:string, files:string[], warnings:object[], missing:object[], mode:string}>}
 * Throws QewError for source errors and Error('missing assets') (with .missing) unless allowMissing.
 */
export async function buildPresentation({ input, output, embed = false, assetsDir = false, runtimeUrl, allowMissing = false, seed, params, controls = true, autohide = false, autoplay = false, loop = false, muted = false, webAudio = false, root, sources, variables }) {
  const compiled = await compileFile(input, { seed, params, root, sources });
  const timeline = variables == null ? compiled.timeline : withVariableValues(compiled.timeline, variables);
  const { found, missing } = await resolveFromDisk(timeline, dirname(resolve(input)), { root });
  if (missing.length && !allowMissing) {
    const err = new Error(`missing assets:\n${missing.map(m => `  ${m.source} (line ${m.lines.join(', ')}): ${m.reason}`).join('\n')}`);
    err.missing = missing; throw err;
  }
  const stem = basename(input, extname(input));
  let outDir, htmlPath, mode;
  const isDir = output && (/[\\/]$/.test(output) || await stat(output).then(s => s.isDirectory(), () => false));
  if (isDir || (assetsDir && !output)) { mode = 'directory'; outDir = resolve(output ?? stem); htmlPath = join(outDir, 'index.html'); }
  else { htmlPath = resolve(output ?? `${stem}.html`); outDir = dirname(htmlPath); mode = embed ? 'embedded' : 'directory'; }
  const assetFolder = isDir || assetsDir ? 'assets' : `${basename(htmlPath, extname(htmlPath))}_assets`;
  const runtime = runtimeUrl ? undefined : await bundleRuntime(readRuntimeSource);
  const files = [htmlPath];
  let tl = timeline, assets;
  if (embed) {
    mode = 'embedded'; assets = {};
    for (const f of found) assets[f.source] = `data:${f.mime};base64,${(await readFile(f.abs)).toString('base64')}`;
  } else {
    const map = assetPaths(found.map(f => f.source), assetFolder);
    for (const f of found) {
      const dest = join(outDir, map[f.source]);
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(f.abs, dest);
      files.push(dest);
    }
    tl = rewriteSources(timeline, map);
  }
  const html = buildHtml({ timeline: tl, assets, runtime, runtimeUrl, controls, autohide, autoplay, loop, muted, webAudio });
  await mkdir(dirname(htmlPath), { recursive: true });
  await writeFile(htmlPath, html);
  return { html, files: files.map(f => relative(process.cwd(), f) || f), warnings: timeline.warnings, missing, mode };
}
