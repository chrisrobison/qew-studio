// Qew loader, Node adapter: reads includes from disk, confined to an authorized project root.
// Every path is resolved with realpath first, so `..` segments and symlinks cannot reach outside the root.
import { readFile, realpath } from 'node:fs/promises';
import { dirname, basename, resolve, sep } from 'node:path';
import { loadDocument, compileProject } from './loader.js';

const inside = (root, p) => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);

/** @returns { name, read, canonical, root, dir } for an entry file. `root` defaults to the entry's folder. */
export async function nodeProject(entryPath, { root, sources = {} } = {}) {
  const abs = await realpath(resolve(entryPath));
  const rootReal = await realpath(resolve(root ?? dirname(abs)));
  if (!inside(rootReal, abs)) throw Object.assign(new Error(`${entryPath} is outside the project root ${rootReal}`), { code: 'ESCAPE' });
  const dir = await realpath(dirname(resolve(entryPath)));
  const overlay = new Map();
  for (const [path, text] of Object.entries(sources)) {
    if (typeof text !== 'string' || /^([a-z][a-z0-9+.-]*:|[\\/])/i.test(path)) throw new Error('included sources must have relative paths and string contents');
    const target = resolve(dir, path);
    if (!inside(rootReal, target)) throw new Error(`${path} is outside the project root`);
    // Existing symlinks, including those on a parent folder, cannot escape the root.
    let parent = target;
    for (;;) {
      try { const r = await realpath(parent); if (!inside(rootReal, r)) throw Object.assign(new Error(`${path} resolves outside the project root`), { code: 'ESCAPE' }); break; }
      catch (err) { if (err.code !== 'ENOENT') throw err; const next = dirname(parent); if (next === parent) throw err; parent = next; }
    }
    overlay.set(target, text);
  }
  const real = async rel => {
    const r = await realpath(resolve(dir, rel));
    if (!inside(rootReal, r)) throw Object.assign(new Error(`${rel} resolves outside the project root`), { code: 'ESCAPE' });
    return r;
  };
  return {
    name: basename(entryPath), root: rootReal, dir,
    canonical: async rel => { try { return await real(rel); } catch (e) { if (e.code === 'ESCAPE') throw e; return resolve(dir, rel); } },
    read: async rel => overlay.has(resolve(dir, rel)) ? overlay.get(resolve(dir, rel)) : readFile(await real(rel), 'utf8'),
  };
}

export async function loadFile(entryPath, opts = {}) {
  const p = await nodeProject(entryPath, opts);
  return loadDocument(p.name, p);
}
/** Compile a `.qew` file from disk, following its includes. Returns { timeline, files, doc }. */
export async function compileFile(entryPath, { root, sources, ...opts } = {}) {
  const p = await nodeProject(entryPath, { root, sources });
  return compileProject(p.name, { ...p, ...opts });
}
