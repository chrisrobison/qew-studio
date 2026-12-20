// The Library and gallery share real Qew files. Installing a component copies its sources and
// referenced local assets into a portable project package, without overwriting the user's files.
import { compileProject, fetchReader } from '../loader/loader.js';
import { collectSources } from '../export/assets.js';
import { joinPath } from '../core/link.js';

export const COMPONENTS = [
  { id: 'component:lower-third', kind: 'component', module: 'lowerThird', label: 'Lower third', file: 'lower-third.qew', duration: 6,
    description: 'Name and role on a navy plate. Live values: name, roleLine.', sample: 'Name + role',
    params: { person: 'Name Surname', role: 'Guest contributor', hold: { $time: '6s' }, nameSize: 64, roleSize: 36 } },
  { id: 'component:ticker', kind: 'component', module: 'ticker', label: 'Scrolling ticker', file: 'ticker.qew', duration: 24,
    description: 'Scrolling headlines with a solid plate. Live value: headline.', sample: 'HEADLINES →',
    params: { text: 'HEADLINES: Your latest update goes here   ◆   More news as it happens', hold: { $time: '24s' }, speed: 240, fontSize: 38 } },
  { id: 'component:live-bug', kind: 'component', module: 'live', label: 'LIVE bug', file: 'live-bug.qew', duration: 24,
    description: 'Live status and station identity. Live value: label.', sample: '● LIVE',
    params: { station: 'QEW 24', hold: { $time: '24s' }, fontSize: 44 } },
];

export async function loadComponent(component, base = new URL('../../examples/components/', import.meta.url), fetchImpl = fetch) {
  const url = new URL(component.file, base), read = fetchReader(url, fetchImpl), sources = new Map();
  const text = await read(component.file);
  sources.set('', text);
  const { timeline } = await compileProject({ name: component.file, text }, { read: async path => {
    const content = await read(path); sources.set(path, content); return content;
  } });
  const assets = new Map();
  for (const { source } of collectSources(timeline)) {
    const res = await fetchImpl(new URL(source, url));
    if (!res.ok) throw new Error(`Could not load component asset ${source} (${res.status})`);
    assets.set(source, await res.blob());
  }
  return { name: component.file, sources, assets };
}

/** Plan all paths before changing source buffers. Local assets and modules cannot overwrite a project file. */
export function componentPackage(project, component, bundle, assetPaths = []) {
  const paths = [...bundle.sources.keys(), ...bundle.assets.keys()];
  const depth = Math.max(0, ...paths.map(p => p.split('/').findIndex(part => part !== '..')).map(n => Math.max(0, n)));
  const inside = 'source/'.repeat(depth);
  const slug = component.id.split(':').at(-1);
  let root = `components/${slug}`, count = 2;
  const occupied = [...project.sources.keys(), ...assetPaths];
  while (occupied.some(path => path === root || path.startsWith(root + '/'))) root = `components/${slug}-${count++}`;
  const base = `${root}/${inside}`;
  const files = [...bundle.sources].map(([path, text]) => [joinPath(base.replace(/\/$/, ''), path || bundle.name), text]);
  const assets = [...bundle.assets].map(([path, blob]) => [joinPath(base.replace(/\/$/, ''), path), blob]);
  return { entry: joinPath(base.replace(/\/$/, ''), bundle.name), files, assets };
}
