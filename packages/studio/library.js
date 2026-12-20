// Qew Studio's Library: a browsable shelf of the media a project can use and of ready-made text styles. Drag a tile onto the
// timeline (or double-click it, or press Enter) and the editor writes the clip into the .qew source like any other edit.
// UI only: it holds no timeline logic, and what travels in a drag is just an id that this module resolves, so nothing a
// foreign page drags in can put text into the script.
import { COMPONENTS } from './components.js';
import { kindOf } from './media-kinds.js';

export const ASSET_MIME = 'application/x-qew-asset';

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(k => k != null && k !== false));
  return el;
};

/** Ready-made text styles. Each becomes one ordinary `text` clip with these options. */
export const PRESETS = [
  { id: 'preset:title', kind: 'text', label: 'Title', text: 'Your title', duration: 4, sample: 'Title',
    options: { position: 'center', size: 80, weight: 'bold', fade: { in: '500ms', out: '500ms' } } },
  { id: 'preset:lower-third', kind: 'text', label: 'Lower third', text: 'Name Surname', duration: 5, sample: 'Lower third',
    options: { position: '5% 80%', size: 56, weight: 'bold', outline: { color: '#000000', width: 4 }, fade: { in: '300ms', out: '300ms' } } },
  { id: 'preset:caption', kind: 'text', label: 'Caption', text: 'Caption text', duration: 4, sample: 'Caption',
    options: { position: 'bottom', size: 38, outline: { color: '#000000', width: 3 }, fade: { in: '200ms', out: '200ms' } } },
  { id: 'preset:live-bug', kind: 'text', label: 'LIVE bug', text: '● LIVE', duration: 10, sample: '● LIVE',
    options: { position: 'top-left', size: 44, weight: 'bold', color: '#ff4d4d', outline: { color: '#000000', width: 3 } } },
  { id: 'preset:ticker', kind: 'text', label: 'Ticker line', text: 'HEADLINE: something happened', duration: 6, sample: 'HEADLINE: …',
    options: { position: 'bottom', size: 38, weight: 'bold', outline: { color: '#000000', width: 3 }, fade: { in: '300ms', out: '300ms' } } },
];

const FILTERS = [['all', 'All'], ['image', 'Images'], ['video', 'Video'], ['audio', 'Audio'], ['text', 'Text'], ['component', 'Components']];
const fmtDur = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const fmtSize = n => n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;

/**
 * @param {object} o
 * @param {HTMLElement} o.root
 * @param {(asset:object) => void} o.onAdd       add this asset at the playhead (double-click / Enter / the + button)
 * @param {(files:File[]) => Promise<void>|void} [o.onFiles]  media files dropped on the panel or chosen with "Add files"
 * @param {object[]} [o.presets]
 */
export function createLibrary({ root, onAdd, onFiles, presets = PRESETS, components = COMPONENTS }) {
  const items = new Map();       // id -> item (media only; presets live in `presets`)
  const tiles = new Map();       // id -> tile element
  let filter = 'all', query = '';
  const assets = new Map([...presets, ...components].map(p => [p.id, p]));

  const search = h('input', { type: 'search', placeholder: 'Search the library', 'aria-label': 'Search the library', oninput: e => { query = e.target.value.trim().toLowerCase(); applyFilter(); } });
  const fileInput = h('input', { type: 'file', multiple: true, accept: 'video/*,audio/*,image/*', hidden: true,
    onchange: e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) onFiles?.(f); } });
  const addFiles = h('button', { class: 'mini2', type: 'button', title: 'Choose images, video or audio from this computer', onclick: () => fileInput.click() }, '+ Add files');
  const chips = FILTERS.map(([k, label]) => h('button', { type: 'button', class: `chip${k === filter ? ' on' : ''}`, 'data-f': k, onclick: () => { filter = k; chips.forEach(c => c.classList.toggle('on', c.dataset.f === k)); applyFilter(); } }, label));
  const mediaGrid = h('div', { class: 'lgrid', role: 'list', 'aria-label': 'Media' });
  const presetGrid = h('div', { class: 'lgrid', role: 'list', 'aria-label': 'Text styles' });
  const componentGrid = h('div', { class: 'lgrid', role: 'list', 'aria-label': 'Components' });
  const componentHead = h('h3', {}, 'Components');
  const empty = h('div', { class: 'lempty' }, 'No media yet. Drop images, video or audio here, or use “+ Add files”.');
  const mediaHead = h('h3', {}, 'Media'), presetHead = h('h3', {}, 'Text styles');
  const hint = h('div', { class: 'lhint' }, 'Drag onto the timeline, or double-click to add at the playhead.');
  root.classList.add('library');
  root.append(h('div', { class: 'ltools' }, search, addFiles, fileInput), h('div', { class: 'lchips' }, chips), hint,
    componentHead, componentGrid, mediaHead, mediaGrid, empty, presetHead, presetGrid);

  // dropping files from the desktop onto the panel adds them to the library
  const hasFiles = e => [...(e.dataTransfer?.types ?? [])].includes('Files');
  root.addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; root.classList.add('dropping'); } });
  root.addEventListener('dragleave', e => { if (!root.contains(e.relatedTarget)) root.classList.remove('dropping'); });
  root.addEventListener('drop', e => {
    root.classList.remove('dropping');
    if (!hasFiles(e)) return;
    e.preventDefault();
    const f = [...e.dataTransfer.files].filter(x => kindOf(x.name) || /^(image|video|audio)\//.test(x.type));
    if (f.length) onFiles?.(f);
  });

  function dragStart(e, id) {
    e.dataTransfer.setData(ASSET_MIME, JSON.stringify({ id }));
    e.dataTransfer.effectAllowed = 'copy';
  }

  function mediaTile(item) {
    const thumb = h('div', { class: 'thumb' });
    const badge = h('span', { class: 'dur' });
    const showDur = () => { badge.textContent = item.duration ? fmtDur(item.duration) : ''; };
    if (item.kind === 'image') thumb.append(h('img', { src: item.url, alt: '', loading: 'lazy', draggable: 'false' }));
    else if (item.kind === 'video') {
      const v = h('video', { src: item.url, preload: 'metadata', playsinline: true, draggable: 'false' });
      v.muted = true;
      v.addEventListener('loadedmetadata', () => { item.duration = v.duration; showDur(); v.currentTime = Math.min(0.1, v.duration / 2 || 0); });
      thumb.append(v);
      thumb.addEventListener('pointerenter', () => { v.play().catch(() => {}); });
      thumb.addEventListener('pointerleave', () => { v.pause(); v.currentTime = Math.min(0.1, v.duration / 2 || 0); });
    } else {
      thumb.classList.add('audio'); thumb.append(h('span', { class: 'wave' }, '♪'));
      const a = new Audio(); a.preload = 'metadata';
      a.addEventListener('loadedmetadata', () => { item.duration = a.duration; showDur(); });
      a.src = item.url;
    }
    showDur();
    const add = h('button', { class: 'ladd', type: 'button', title: 'Add at the playhead', 'aria-label': `Add ${item.name} at the playhead`, onclick: e => { e.stopPropagation(); onAdd(item); } }, '+');
    const el = h('div', { class: `ltile ${item.kind}`, role: 'listitem', tabindex: 0, draggable: 'true', 'data-id': item.id,
      title: `${item.source}\n${item.kind}${item.size != null ? ` · ${fmtSize(item.size)}` : ''}\nDrag to the timeline · double-click to add at the playhead` },
      thumb, h('div', { class: 'lname' }, item.name), h('span', { class: 'kind' }, item.kind), badge, h('i', { class: 'used', title: 'Used in this script' }), add);
    el.addEventListener('dragstart', e => dragStart(e, item.id));
    el.addEventListener('dblclick', () => onAdd(item));
    el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === el) { e.preventDefault(); onAdd(item); } });
    return el;
  }
  function presetTile(p) {
    const add = h('button', { class: 'ladd', type: 'button', title: 'Add at the playhead', 'aria-label': `Add ${p.label} at the playhead`, onclick: e => { e.stopPropagation(); onAdd(assets.get(p.id)); } }, '+');
    const el = h('div', { class: `ltile ${p.kind}`, role: 'listitem', tabindex: 0, draggable: 'true', 'data-id': p.id, title: `${p.label}: ${p.description ?? 'a text clip with this styling'}\nDrag to the timeline · double-click to add at the playhead` },
      h('div', { class: `thumb sample ${p.id.slice(7)}` }, h('span', {}, p.sample)), h('div', { class: 'lname' }, p.label), add);
    el.addEventListener('dragstart', e => dragStart(e, p.id));
    el.addEventListener('dblclick', () => onAdd(assets.get(p.id)));
    el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === el) { e.preventDefault(); onAdd(assets.get(p.id)); } });
    return el;
  }
  presetGrid.append(...presets.map(presetTile));
  componentGrid.append(...components.map(presetTile));

  function applyFilter() {
    const match = el => {
      const kind = el.classList.contains('component') ? 'component' : el.classList.contains('text') ? 'text' : [...el.classList].find(c => ['image', 'video', 'audio'].includes(c));
      return (filter === 'all' || filter === kind) && (!query || (el.textContent + ' ' + (el.title ?? '')).toLowerCase().includes(query));
    };
    let shown = 0;
    for (const el of tiles.values()) { const m = match(el); el.hidden = !m; if (m) shown++; }
    for (const el of [...presetGrid.children, ...componentGrid.children]) el.hidden = !match(el);
    componentHead.hidden = componentGrid.hidden = ![...componentGrid.children].some(el => !el.hidden);
    const anyPreset = [...presetGrid.children].some(el => !el.hidden);
    mediaHead.hidden = mediaGrid.hidden = ['text', 'component'].includes(filter);
    presetHead.hidden = presetGrid.hidden = !anyPreset;
    empty.hidden = shown > 0 || ['text', 'component'].includes(filter);
    empty.textContent = items.size ? 'Nothing matches.' : 'No media yet. Drop images, video or audio here, or use “+ Add files”.';
  }

  return {
    /** Component tiles include built-ins and the displayed components already in this project. */
    setComponents(list) {
      const existing = new Map([...componentGrid.children].map(el => [el.dataset.id, el]));
      const ids = new Set(list.map(item => item.id));
      for (const item of components) if (!ids.has(item.id)) { assets.delete(item.id); existing.get(item.id)?.remove(); }
      components = list;
      let prev = null;
      for (const item of components) {
        assets.set(item.id, item);
        const el = existing.get(item.id) ?? presetTile(item);
        if (el.parentNode !== componentGrid || el.previousSibling !== prev) componentGrid.insertBefore(el, prev ? prev.nextSibling : componentGrid.firstChild);
        prev = el;
      }
      applyFilter();
    },
    /** Replace the media list. Tiles of items that stay are kept (no reloading of thumbnails); new ones are added in order. */
    setItems(list) {
      const ids = new Set(list.map(i => i.id));
      for (const [id, el] of tiles) if (!ids.has(id)) { el.remove(); tiles.delete(id); items.delete(id); assets.delete(id); }
      let prev = null;
      for (const it of list) {
        const known = items.get(it.id);
        if (known && known.url === it.url) { Object.assign(known, { source: it.source, origin: it.origin, size: it.size ?? known.size }); it.duration = known.duration; }
        else {
          if (tiles.has(it.id)) tiles.get(it.id).remove();
          items.set(it.id, it); assets.set(it.id, it); tiles.set(it.id, mediaTile(it));
        }
        const el = tiles.get(it.id);
        if (el.parentNode !== mediaGrid || el.previousSibling !== prev) mediaGrid.insertBefore(el, prev ? prev.nextSibling : mediaGrid.firstChild);
        prev = el;
      }
      applyFilter();
    },
    /** Mark which sources the script already uses. */
    setUsed(sources) {
      for (const [id, it] of items) tiles.get(id)?.classList.toggle('inuse', sources.has(it.source));
    },
    get: id => assets.get(id) ?? null,
    get count() { return items.size; },
  };
}
