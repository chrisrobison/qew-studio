// Qew loader layer: finds, reads and parses the files an entry file includes. The core stays pure and synchronous;
// everything that touches a file system or the network lives behind the `read` function you pass in.
//
//   const doc = await loadDocument('main.qew', { read: rel => text })   // rel = path relative to the entry file's folder
//   const timeline = compileTimeline(doc, { params })                   // core, synchronous
//
// Every parsed document carries `file` (path relative to the entry's folder, posix; null for the entry itself) and
// `dir` (its folder), which the linker uses to resolve media relative to the file that names it and to label errors.
import { parse, compileTimeline, QewError, joinPath } from '../core/index.js';

const dirOf = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';

/**
 * @param entry  the entry file's name (e.g. 'main.qew') or { name, text } when you already have its text
 * @param read   async (relativePath) => string. Resolves against the entry's folder; throws on missing/forbidden.
 * @param canonical optional async (relativePath) => string identity (e.g. realpath) so two spellings of one file are one file
 * @returns {Promise<{ doc, files: string[] }>}  `doc` is the parsed entry with every include's `.module` attached
 */
export async function loadDocument(entry, { read, canonical = async p => new URL(p, 'https://qew.invalid/').href } = {}) {
  if (typeof read !== 'function') throw new TypeError('loadDocument needs a read(path) function');
  const name = typeof entry === 'string' ? entry : entry.name;
  const cache = new Map(), files = [name], labels = new Map();
  const entryText = typeof entry === 'string' ? await read(name) : entry.text;
  const root = parse(entryText);
  root.file = null; root.dir = '';
  const rootKey = await canonical(name); labels.set(rootKey, name);

  async function resolveIncludes(doc, chain, ownerFile) {
    for (const inc of doc.includes) {
      const rel = joinPath(doc.dir, inc.path);
      let key;
      try { key = await canonical(rel); }
      catch (err) { throw new QewError(inc.line, `cannot include "${inc.path}": ${err.message}`, ownerFile); }
      if (!labels.has(key)) labels.set(key, rel);
      const cycleAt = chain.indexOf(key);
      if (cycleAt >= 0) throw new QewError(inc.line, `circular include: ${[...chain.slice(cycleAt), key].map(k => labels.get(k) ?? k).join(' → ')}`, ownerFile);
      let mod = cache.get(key);
      if (!mod) {
        let text;
        try { text = await read(rel); } catch (err) {
          const why = err?.code === 'ENOENT' || err?.status === 404 ? 'file not found' : err?.code === 'ESCAPE' ? 'outside the project root' : (err?.message ?? String(err));
          throw new QewError(inc.line, `cannot include "${inc.path}" (${rel}): ${why}; include chain: ${[...chain, key].map(k => labels.get(k) ?? k).join(' → ')}`, ownerFile);
        }
        try { mod = parse(text, { module: true }); } catch (err) {
          if (err instanceof QewError) throw new QewError(err.line, err.detail, rel);
          throw err;
        }
        mod.file = rel; mod.dir = dirOf(rel);
        cache.set(key, mod); files.push(rel);
        await resolveIncludes(mod, [...chain, key], rel);
      }
      inc.module = mod;
    }
  }
  await resolveIncludes(root, [rootKey], null);
  return { doc: root, files };
}

/** Load and compile in one step. `opts` are compileTimeline options ({ params, seed, ... }). */
export async function compileProject(entry, { read, canonical, ...opts } = {}) {
  const { doc, files } = await loadDocument(entry, { read, canonical });
  const timeline = compileTimeline(doc, opts);
  return { timeline, files, doc };
}

/** A `read` for browsers: fetches `rel` relative to `base` and refuses other origins. */
export function fetchReader(base, fetchImpl = globalThis.fetch) {
  const b = new URL(base, globalThis.location?.href);
  return async rel => {
    const url = new URL(rel, b);
    if (!/^https?:$/.test(url.protocol) || url.origin !== b.origin) throw Object.assign(new Error(`${rel} is on another origin`), { code: 'ESCAPE' });
    const res = await fetchImpl(url);
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    if (res.url && new URL(res.url).origin !== b.origin) throw Object.assign(new Error(`${rel} redirected to another origin`), { code: 'ESCAPE' });
    return res.text();
  };
}
