// Source buffers shared by every component instance. Browsers edit buffers; saving downloads files,
// never silently writes to a server. Compilation stays synchronous once dependencies have loaded.
import { parse, compileTimeline, joinPath, QewError } from '../core/index.js';
import { loadDocument, fetchReader } from '../loader/loader.js';

const normalized = path => {
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return new URL(path).href;
  const out = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' && out.length && out.at(-1) !== '..') out.pop(); else out.push(part);
  }
  return (path.startsWith('/') ? '/' : '') + out.join('/');
};
export class ProjectSources {
  constructor(text, base, name) {
    this.base = base; this.name = name ?? (new URL(base).pathname.split('/').pop() || 'main.qew');
    this.local = false; this.sources = new Map([['', text]]);
  }
  snapshot() { return [...this.sources]; }
  restore(snapshot) { this.sources = new Map(snapshot); }
  get(file = '') { return this.sources.get(normalized(file ?? '')); }
  set(file, text) { this.sources.set(normalized(file ?? ''), text); }
  async load() {
    const read = this.local ? async path => { throw Object.assign(new Error(`${path} was not imported; open the whole project folder`), { code: 'ENOENT' }); } : fetchReader(this.base);
    await loadDocument({ name: this.name, text: this.get() }, {
      canonical: p => new URL(p, this.base).href,
      read: async path => {
        const key = normalized(path);
        if (!this.sources.has(key)) {
          const text = await read(path);
          if (!this.sources.has(key)) this.sources.set(key, text);
        }
        return this.sources.get(key);
      },
    });
  }
  compile(opts = {}) {
    const root = parse(this.get()), cache = new Map();
    const rootKey = new URL(this.name, this.base).href;
    const attach = (doc, file, chain) => {
      doc.file = file || null; doc.dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';
      for (const inc of doc.includes) {
        const path = normalized(joinPath(doc.dir, inc.path)), key = new URL(path, this.base).href;
        if (chain.includes(key)) throw new QewError(inc.line, `circular include: ${[...chain, key].join(' → ')}`, file);
        if (!this.sources.has(path)) throw Object.assign(new QewError(inc.line, `include "${inc.path}" has not been loaded`, file), { code: 'UNLOADED' });
        if (!cache.has(key)) {
          let mod;
          try { mod = parse(this.sources.get(path), { module: true }); }
          catch (err) { throw new QewError(err.line, err.detail ?? err.message, path); }
          cache.set(key, mod); attach(mod, path, [...chain, key]);
        }
        inc.module = cache.get(key);
      }
    };
    attach(root, '', [rootKey]);
    return compileTimeline(root, opts);
  }
}

/** Resolve a project-relative asset path for use in an included source file. */
export function sourceRelativePath(source, file = '') {
  if (!source || /^([a-z][a-z0-9+.-]*:|\/)/i.test(source)) return source;
  const dir = file.split('/').slice(0, -1), parts = source.split('/');
  while (dir.length && parts.length && dir[0] === parts[0]) { dir.shift(); parts.shift(); }
  return '../'.repeat(dir.length) + parts.join('/');
}

// Present one instance in its own local clock and namespace while the player keeps the parent clock.
export function componentView(timeline, id) {
  if (!id) return timeline;
  const instance = timeline.components?.find(c => c.id === id);
  if (!instance) return timeline;
  const prefix = instance.trackPrefix, strip = s => s?.startsWith(prefix) ? s.slice(prefix.length) : s;
  const clips = timeline.clips.filter(c => c.components?.includes(id)).map(c => {
    const parents = c.components.slice(c.components.indexOf(id) + 1);
    const source = sourceRelativePath(c.source, instance.file);
    return { ...c, source, start: c.start - instance.start, end: c.end - instance.start, track: strip(c.track),
      name: strip(c.name), file: c.file === instance.file ? undefined : c.file,
      components: parents, automation: c.automation.map(a => ({ ...a, start: a.start - instance.start, end: a.end - instance.start })) };
  });
  const tracks = timeline.tracks.filter(t => t.id.startsWith(prefix) && clips.some(c => c.track === strip(t.id))).map(t => ({ ...t, id: strip(t.id) }));
  const descendants = new Set(timeline.components?.filter(c => c.parent === id).map(c => c.id));
  for (const c of timeline.components ?? []) if (descendants.has(c.parent)) descendants.add(c.id);
  const components = (timeline.components ?? []).filter(c => descendants.has(c.id)).map(c => ({ ...c,
    parent: c.parent === id ? null : c.parent, ownerFile: c.ownerFile === instance.file ? null : c.ownerFile,
    start: c.start - instance.start, end: c.end - instance.start, trackPrefix: strip(c.trackPrefix) }));
  return { ...timeline, composition: { ...timeline.composition, title: instance.file,
    duration: Math.max(1, instance.end - instance.start) }, tracks, clips, components };
}
