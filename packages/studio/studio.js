// Qew Studio: source editor, compile, preview (<qew-player>), transport controls, timeline inspector, export,
// Web Audio mixer toggle, and (when served by `qew studio`) thumbnails and offline video render.
// All timeline logic comes from Qew Core and all playback from the shared runtime; this file is UI only.
import { parseFragment, decodeSource, takeHandoff } from '../playground/share.js';
import { parse, evaluate, hash } from '../core/index.js';
import '../runtime/qew-player.js';
import { collectSources, assetPaths, rewriteSources, mimeOf } from '../export/assets.js';
import { bundleRuntime } from '../export/bundle.js';
import { buildHtml } from '../export/html.js';
import { zip } from '../export/zip.js';
import { renderStill as paintStill } from '../runtime/painter.js';
import { renderVideo as browserRender, videoSupport } from '../runtime/video-render.js';
import { setupPanes } from './panes.js';
import { createEditor } from './editor.js';
import { attachHighlight } from './highlight.js';
import { createLibrary } from './library.js';
import { kindOf } from './media-kinds.js';
import { checkedVariableValue, copyVariableValue, withVariableValues } from '../core/variables.js';
import { createLiveControls, LiveStates, readStateDocument, statesFileName } from './live-controls.js';
import { addDisplay, setInitialValues, outline } from '../core/edit.js';
import { COMPONENTS, loadComponent, componentPackage } from './components.js';
import { ProjectSources, componentView, sourceRelativePath } from './project.js';

const $ = s => document.querySelector(s);
const panes = setupPanes();
const editor = $('#editor');
attachHighlight(editor);
let EXAMPLES = [{ file: 'first-qew.qew', title: 'first-qew' }]; // replaced by examples/index.json when it loads
const fmt = n => `${Math.floor(n / 60)}:${(n % 60).toFixed(1).padStart(4, '0')}`;
const num = n => +n.toFixed(2);

let timeline = null, baseUrl = new URL('../../examples/', import.meta.url).href, wantTime = 0;
let componentImports = new Map();
const componentBundles = new Map();
let project = new ProjectSources('', baseUrl), activeFile = '', activeComponent = null, compileGeneration = 0;
let liveOverrides = {}, stateBook = null, applyingLive = false, loadingPreview = false, mountedKey = null, resumePreview = false;
const localMedia = new Map(); // file name -> File
let blobUrls = {};
const mediaErrors = new Set();

const player = document.createElement('qew-player');
$('#preview').append(player);

// --- messages ------------------------------------------------------------------------------------
function msg(text, error = false) { $('#message').textContent = text; $('#message').classList.toggle('error', error); }
function problems(list) {
  const box = $('#problems');
  box.hidden = !list.length;
  box.replaceChildren(...list.map(p => {
    const d = document.createElement('div');
    d.className = p.kind; d.textContent = `${p.line ? `Line ${p.line}: ` : ''}${p.text}`;
    if (p.line) d.onclick = () => openSource(p.file, p.line);
    return d;
  }));
}
function gotoLine(n) {
  panes.showSource();
  const lines = editor.value.split('\n');
  const start = lines.slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0);
  editor.focus(); editor.setSelectionRange(start, start + (lines[n - 1]?.length ?? 0));
  editor.scrollTop = Math.max(0, (n - 4) * 20.8);
}

// --- compile ---------------------------------------------------------------------------------------
// Explicit compiles (button, Ctrl/Cmd+Enter) are acknowledged visibly: the status flashes and shows the time, so a
// click on an already-compiled script still reads as "done" rather than as nothing happening.
function flash(el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
function compile(explicit = false) {
  const generation = ++compileGeneration;
  project.set(activeFile, editor.value);
  mediaErrors.clear();
  try {
    const doc = parse(project.get());
    timeline = project.compile({ seed: doc.seed === 'daily' ? undefined : 'studio' });
  } catch (e) {
    if (e.code === 'UNLOADED') {
      const loadingProject = project;
      msg('Loading included files…');
      return loadingProject.load().then(() => generation === compileGeneration && loadingProject === project ? compile(explicit) : false).catch(err => {
        if (generation !== compileGeneration || loadingProject !== project) return false;
        msg(err.message, true); problems([{ kind: 'err', file: err.file, line: err.line, text: err.message }]); return false;
      });
    }
    msg(e.message, true);
    problems([{ kind: 'err', file: e.file, line: e.line, text: e.message }]);
    if (explicit === true) flash($('#message'));
    return false;
  }
  problems(timeline.warnings.map(w => ({ kind: 'warn', line: w.line, text: w.message })));
  liveOverrides = Object.fromEntries(Object.entries(liveOverrides).flatMap(([name, value]) => {
    try { return [[name, checkedVariableValue(timeline, name, value)]]; } catch { return []; }
  }));
  loadPlayer();
  liveControls.setTimeline(timeline, liveValues());
  $('#live-count').textContent = Object.keys(timeline.variables ?? {}).length ? `(${Object.keys(timeline.variables).length})` : '';
  $('#preview').style.setProperty('--preview-aspect', timeline.composition.width / timeline.composition.height);
  $('#showname').textContent = timeline.composition.title;
  const n = timeline.clips.length;
  $('#summary').textContent = `${n} clip${n === 1 ? '' : 's'} · ${timeline.tracks.length} tracks · ${num(timeline.composition.duration)}s · ${timeline.composition.width}×${timeline.composition.height}`;
  const at = explicit === true ? ` · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : '';
  msg((timeline.warnings.length ? `Compiled with ${timeline.warnings.length} warning(s)` : 'Compiled ✓') + at);
  if (explicit === true) { flash($('#message')); flash($('#compile')); }
  const state = snapshot();
  if (lastText != null && JSON.stringify(lastText.sources) !== JSON.stringify(state.sources) && !internalEdit) { past.push(lastText); future.length = 0; }
  lastText = state;
  refreshFiles();
  tle.render();
  refreshLibrary();
  return true;
}
function loadPlayer() {
  const key = JSON.stringify(timeline) + '|' + baseUrl + '|' + JSON.stringify(blobUrls) + '|' + player.webaudio;
  if (mountedKey === key && player.player && !loadingPreview) return;
  wantTime = Math.min(player.currentTime, timeline.composition.duration);
  resumePreview = !player.paused;
  mountedKey = key; loadingPreview = true;
  player.baseUrl = baseUrl;
  player.assets = Object.keys(blobUrls).length ? blobUrls : null;
  player.timeline = timeline;
}

// --- player wiring ---------------------------------------------------------------------------------
player.addEventListener('ready', () => {
  loadingPreview = false; applyingLive = true;
  try { for (const [name, value] of Object.entries(liveOverrides)) player.set(name, value); } finally { applyingLive = false; }
  $('#seek').max = timeline.composition.duration;
  for (const id of ['play', 'restart', 'seek']) $('#' + id).disabled = false;
  if (wantTime) player.seek(wantTime);
  if (resumePreview) player.play().catch(() => {});
  liveControls.sync(liveValues()); refresh();
});
player.addEventListener('error', e => {
  const d = e.detail;
  if (d.fatal) { msg(d.message, true); return; }
  if (mediaErrors.has(d.message)) return;
  mediaErrors.add(d.message);
  const box = $('#problems'); box.hidden = false;
  const div = document.createElement('div'); div.className = 'err'; div.textContent = d.message;
  if (d.line) div.onclick = () => gotoLine(d.line);
  box.append(div);
});
for (const t of ['timeupdate', 'play', 'pause', 'ended', 'seeked']) player.addEventListener(t, refresh);

function refresh() {
  if (!timeline) return;
  const t = player.currentTime;
  $('#seek').value = t;
  $('#clock').textContent = `${fmt(t)} / ${fmt(timeline.composition.duration)}`;
  $('#play').textContent = player.paused ? '▶ Play' : '❚❚ Pause';
  $('#playstate').textContent = player.ended ? 'Ended' : player.paused ? 'Paused' : 'Playing';
  tle.placePlayhead();
  const layers = evaluate(timeline, t, { variables: liveValues() }).layers;
  $('#detail').replaceChildren(...(layers.length ? layers : [null]).map(l => {
    const d = document.createElement('div');
    d.innerHTML = l ? '' : 'No active clips';
    if (l) {
      const b = document.createElement('b'); b.textContent = l.track;
      const what = l.type === 'text' ? `“${l.text}”` : l.source;
      d.append(b, ` · ${l.type} · ${what} · opacity ${Math.round(l.opacity * 100)}%${l.type === 'image' || l.type === 'text' ? '' : ` · volume ${Math.round(l.volume * 100)}%`} · ${fmt(l.localTime)} in`);
    }
    return d;
  }));
}

$('#play').onclick = async () => { if (player.paused) { await player.play(); } else player.pause(); };
$('#restart').onclick = () => player.seek(0);
$('#seek').oninput = e => player.seek(+e.target.value);

// --- timeline editor ----------------------------------------------------------------------------------
// Undo/redo: whole-text snapshots (scripts are small). Edits made by the editor, undo and redo are "internal"; edits typed
// in the source become one step each time they are compiled.
let lastText = null, internalEdit = false;
const past = [], future = [];
const snapshot = () => ({ sources: project.snapshot(), file: activeFile, component: activeComponent, imports: [...componentImports] });
function restore(state) {
  project.restore(state.sources); componentImports = new Map(state.imports ?? []); activeFile = state.file; activeComponent = state.component;
  editor.value = project.get(activeFile) ?? ''; tle.selected = null;
  internalEdit = true; try { compile(); } finally { internalEdit = false; }
}
const history = {
  canUndo: () => past.length > 0, canRedo: () => future.length > 0,
  undo() { if (past.length) { project.set(activeFile, editor.value); future.push(snapshot()); restore(past.pop()); } },
  redo() { if (future.length) { project.set(activeFile, editor.value); past.push(snapshot()); restore(future.pop()); } },
  reset() { past.length = 0; future.length = 0; lastText = null; },
};
function editingTimeline() {
  if (!activeFile) return timeline;
  if (activeComponent && timeline?.components?.some(c => c.id === activeComponent && c.file === activeFile)) return componentView(timeline, activeComponent);
  return timeline && { ...timeline, clips: [], tracks: [], components: [] };
}
const localOrigin = () => timeline?.components?.find(c => c.id === activeComponent)?.start ?? 0;
const tle = createEditor({
  timelineEl: $('#timeline'), inspectorEl: $('#inspector'), toolbarEl: $('#tltools'), history,
  onComponent: addComponent, isComponent: () => !!activeFile, getTimeline: editingTimeline, getText: () => editor.value, getTime: () => Math.max(0, player.currentTime - localOrigin()), seek: t => player.seek(t + localOrigin()),
  notify: (text, isError) => msg(text, isError), reveal: gotoLine, knownMedia: () => [...localMedia.keys()].map(path => sourceRelativePath(path, activeFile)), openSource,
  assetForSource: a => a.source ? { ...a, source: sourceRelativePath(a.source, activeFile) } : a,
  getAsset: id => library.get(id), onFiles: async files => addLocalFiles(files),
  apply(text, { label }) {
    project.set(activeFile, editor.value);
    const before = snapshot();
    past.push(before); future.length = 0;
    internalEdit = true;
    try {
      editor.value = text;
      const result = compile();
      if (result === false) { const error = $('#message').textContent; past.pop(); restore(before); msg(error, true); }
      else if (label) msg(`${label} ✓`);
    } finally { internalEdit = false; }
  },
});
function refreshFiles() {
  const selector = $('#source-file'); selector.replaceChildren();
  for (const [file] of project.sources) selector.append(Object.assign(document.createElement('option'), { value: file, textContent: file || project.name }));
  selector.value = activeFile;
  $('#parent-source').hidden = !activeFile;
  $('#source-note').textContent = activeFile ? 'Shared source · changes affect all instances' : '';
}
function openSource(file = '', line = 1, component = null) {
  file ??= '';
  if (project.get(file) == null) return;
  project.set(activeFile, editor.value);
  activeFile = file;
  activeComponent = file ? (component ?? timeline?.components?.find(c => c.file === file)?.id ?? null) : null;
  editor.value = project.get(file); tle.selected = null; refreshFiles(); tle.render(); gotoLine(line);
  setTab('source');
}
$('#source-file').onchange = e => openSource(e.target.value);
$('#parent-source').onclick = () => openSource();

// --- live values and named states -----------------------------------------------------------------------
function liveValues() {
  return Object.fromEntries(Object.entries(timeline?.variables ?? {}).map(([name, declaration]) => [name,
    copyVariableValue(Object.hasOwn(liveOverrides, name) ? liveOverrides[name] : declaration.value)]));
}
function setLiveValue(name, value) {
  const checked = checkedVariableValue(timeline, name, value);
  liveOverrides[name] = checked;
  applyingLive = true;
  try { if (player.player && !loadingPreview) player.set(name, checked); } finally { applyingLive = false; }
  liveControls.sync(liveValues()); refresh();
}
function restoreLiveValues(values) {
  withVariableValues(timeline, values); // validate every entry before any value changes
  for (const [name, value] of Object.entries(values)) setLiveValue(name, value);
}
function resetLiveValues() {
  liveOverrides = {}; applyingLive = true;
  try { if (player.player && !loadingPreview) for (const [name, declaration] of Object.entries(timeline.variables ?? {})) player.set(name, declaration.value); }
  finally { applyingLive = false; }
  liveControls.sync(liveValues(), true); refresh();
}
player.addEventListener('variablechange', e => {
  if (applyingLive || loadingPreview) return;
  liveOverrides[e.detail.name] = copyVariableValue(e.detail.value);
  liveControls.sync(liveValues()); refresh();
});
const liveControls = createLiveControls({
  root: $('#live-controls'), getValues: liveValues, onChange: setLiveValue, onRestore: restoreLiveValues,
  onReset: resetLiveValues, onMakeDefaults: makeSourceDefaults,
  onDownload: text => download(statesFileName(project.name), text, 'application/json'),
});
function initializeLiveProject(data = null) {
  liveOverrides = {}; mountedKey = null; loadingPreview = true;
  let storage = null; try { storage = localStorage; } catch { /* a project download still saves its states */ }
  const identity = data?.project || (project.local ? `local:${project.name}:${hash(project.get() + [...project.sources.keys()].sort().join('|'))}` : `url:${new URL(project.name, project.base).href}`);
  stateBook = new LiveStates(identity, storage); stateBook.load();
  if (data) { stateBook.states.clear(); stateBook.import(data); stateBook.persist(); }
  liveControls.setBook(stateBook); liveControls.setTimeline({ variables: {}, components: [] }, {});
}
async function makeSourceDefaults(values) {
  if (!await compile()) throw new Error($('#message').textContent);
  withVariableValues(timeline, values);
  project.set(activeFile, editor.value);
  const before = snapshot(), current = liveValues();
  const result = setInitialValues(project.get(), values);
  past.push(before); future.length = 0;
  internalEdit = true;
  try {
    project.set('', result.text); activeFile = ''; activeComponent = null; editor.value = result.text; tle.selected = null;
    // Writing tomorrow's defaults must not change the values currently on air.
    liveOverrides = current;
    if (compile() !== true) throw new Error($('#message').textContent);
  } catch (err) { past.pop(); restore(before); throw err; }
  finally { internalEdit = false; }
}

// A render/export owns its timeline and media URLs, even if the preview changes during the job.
async function prepareOutput(mode = 'live') {
  const target = project;
  if (!await compile()) throw new Error($('#message').textContent);
  if (target !== project) throw new Error('The project changed; start the output again');
  const values = mode === 'source' ? {} : liveValues();
  const media = new Map(localMedia), assets = Object.fromEntries([...media].map(([path, file]) => [path, URL.createObjectURL(file)]));
  const output = {
    timeline: withVariableValues(timeline, values), variables: copyVariableValue(values),
    source: project.get(), sources: Object.fromEntries([...project.sources].filter(([file]) => file)),
    baseUrl, assets, media, name: slug(), mode,
    close() { for (const url of Object.values(assets)) URL.revokeObjectURL(url); },
  };
  return output;
}

// Clicking or moving the caret in the source selects the clip on that line
const selectFromCaret = () => {
  if (!timeline) return;
  let line = editor.value.slice(0, editor.selectionStart).split('\n').length;
  let node = outline(editor.value).at(line);
  while (node && ['keyframe', 'animation', 'prop'].includes(node.kind)) node = node.parent;
  if (node?.kind === 'clip') line = node.line;
  if (line !== tle.selected && (editingTimeline().clips.some(c => !c.file && !c.components?.length && c.line === line) || editingTimeline().clips.some(c => !c.file && !c.components?.length && c.automation.some(a => a.line === line)))) tle.select(line);
};
editor.addEventListener('click', selectFromCaret);
editor.addEventListener('keyup', e => { if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key.startsWith('Page')) selectFromCaret(); });

// --- files ---------------------------------------------------------------------------------------------
function setSource(text, base, name) {
  editor.value = text; baseUrl = base; project = new ProjectSources(text, base, name); activeFile = ''; activeComponent = null;
  componentImports = new Map(); initializeLiveProject(); history.reset(); tle.selected = null; folderMedia = []; const result = compile(); loadFolderMedia(); return result;
}
async function loadExample(name) {
  const entry = EXAMPLES.find(e => e.file === name);
  try {
    const url = new URL(`../../examples/${name}`, import.meta.url);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status}`);
    player.toggleAttribute('loop', !!entry?.loop); // kiosk-style examples run unattended
    if (entry?.features?.includes('webaudio')) setMixer(true, { reload: false }); // `pan` is only audible through the mixer
    await setSource(await res.text(), url.href, name);
    $('#exdesc').hidden = !entry?.description; $('#exdesc').textContent = entry ? `${entry.description}${entry.loop ? ' (loops)' : ''}` : '';
  } catch (e) { msg(`Could not load example ${name}: ${e.message}${location.protocol === 'file:' ? ' (serve this folder over http, e.g. python3 -m http.server)' : ''}`, true); }
}
async function loadExampleList() {
  try {
    const res = await fetch(new URL('../../examples/index.json', import.meta.url));
    if (res.ok) EXAMPLES = await res.json();
  } catch { /* keep the built-in list */ }
  const sel = $('#examples'), groups = new Map();
  sel.replaceChildren();
  for (const e of EXAMPLES) {
    const cat = e.category ?? 'Examples';
    if (!groups.has(cat)) { const g = document.createElement('optgroup'); g.label = cat; groups.set(cat, g); sel.append(g); }
    groups.get(cat).append(Object.assign(document.createElement('option'), { value: e.file, textContent: e.title ?? e.file.replace('.qew', '') }));
  }
}
$('#examples').onchange = e => loadExample(e.target.value);
$('#compile').onclick = () => compile(true);
editor.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); compile(true); } });
async function openProjectFiles(files) {
  const sources = files.filter(f => /\.(qew|txt)$/i.test(f.name));
  if (!sources.length) return;
  const path = f => f.webkitRelativePath ? f.webkitRelativePath.split('/').slice(1).join('/') : f.name;
  const entry = sources.find(f => /^(main|index)\.qew$/i.test(path(f))) ?? sources[0];
  const entryPath = path(entry), folder = entryPath.includes('/') ? entryPath.slice(0, entryPath.lastIndexOf('/') + 1) : '';
  project = new ProjectSources(await entry.text(), new URL(entry.name, location.href).href, entry.name);
  project.local = true;
  activeFile = ''; activeComponent = null; baseUrl = project.base;
  for (const f of sources) if (f !== entry) {
    const relative = path(f).startsWith(folder) ? path(f).slice(folder.length) : '../'.repeat(folder.split('/').filter(Boolean).length) + path(f);
    project.set(relative, await f.text());
  }
  localMedia.clear();
  for (const url of Object.values(blobUrls)) URL.revokeObjectURL(url);
  blobUrls = {};
  for (const f of files) if (kindOf(f.name)) {
    const relative = path(f).startsWith(folder) ? path(f).slice(folder.length) : '../'.repeat(folder.split('/').filter(Boolean).length) + path(f);
    localMedia.set(relative, f); blobUrls[relative] = URL.createObjectURL(f);
  }
  $('#mediacount').textContent = `(${localMedia.size})`;
  let states = null, stateError = null;
  const sidecar = files.find(f => path(f) === folder + statesFileName(entry.name));
  if (sidecar) { try { states = readStateDocument(await sidecar.text()); } catch (err) { stateError = err.message; } }
  editor.value = project.get(); componentImports = new Map(); initializeLiveProject(states); history.reset(); tle.selected = null; folderMedia = []; $('#exdesc').hidden = true;
  await compile();
  if (stateError) liveControls.notify(`Could not import saved states: ${stateError}`, true);
}
$('#open').onchange = async e => { await openProjectFiles([...e.target.files]); e.target.value = ''; };
$('#open-project').onchange = async e => { await openProjectFiles([...e.target.files]); e.target.value = ''; };
// Register local files (picked, or dropped on the Library or the timeline) and return them as library assets.
function addLocalFiles(files) {
  const added = [];
  for (const f of files) {
    const kind = kindOf(f.name) ?? (/^(image|video|audio)\//.exec(f.type)?.[1] ?? null);
    if (!kind) continue;
    localMedia.set(f.name, f); added.push(f.name);
  }
  if (!added.length) throw new Error('none of those files is an image, video or audio file');
  for (const u of Object.values(blobUrls)) URL.revokeObjectURL(u);
  blobUrls = Object.fromEntries([...localMedia].map(([n, f]) => [n, URL.createObjectURL(f)]));
  $('#mediacount').textContent = `(${localMedia.size})`;
  refreshLibrary();
  if (timeline) compile();
  return added.map(n => library.get(`media:${n}`)).filter(Boolean);
}
$('#media').onchange = e => { try { addLocalFiles([...e.target.files]); } catch (err) { msg(err.message, true); } e.target.value = ''; };
function download(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
$('#save').onclick = () => download(activeFile?.split('/').pop() || project.name, editor.value, 'text/plain');
$('#save-project').onclick = async () => {
  if (!await compile()) return;
  try {
    const enc = new TextEncoder(), files = [], assets = collectSources(timeline).map(s => s.source);
    // A common enclosing folder preserves ../ references without unsafe archive paths.
    const paths = [...project.sources.keys(), ...assets];
    const depth = Math.max(0, ...paths.map(p => p.split('/').filter((part, i, all) => part === '..' && all.slice(0, i).every(x => x === '..')).length));
    const prefix = 'project/'.repeat(depth);
    const archivePath = p => decodeURIComponent(new URL(p, `https://qew.invalid/${prefix}`).pathname.slice(1));
    for (const [file, text] of project.sources) files.push({ name: archivePath(file || project.name), data: enc.encode(text) });
    files.push({ name: archivePath(statesFileName(project.name)), data: enc.encode(stateBook.serialize()) });
    for (const source of assets) files.push({ name: archivePath(source), data: await fetchAsset(source) });
    download(`${slug()}-project.zip`, zip(files), 'application/zip');
  } catch (err) { msg(`Could not save project: ${err.message}`, true); }
};
const slug = () => (timeline?.composition.title || 'presentation').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'presentation';

// --- library ---------------------------------------------------------------------------------------------
// Media the project can use: what the script already references, files added from this computer, and the media folder
// next to the script (listed by `qew studio`, or by examples/library.json on static hosting). Text styles come with the panel.
let folderMedia = [];
const library = createLibrary({
  root: $('#library'),
  onAdd: a => tle.ops.addAsset(a),
  onFiles: files => { try { addLocalFiles(files); } catch (err) { msg(err.message, true); } },
});
async function addComponent(asset, at = {}) {
  const target = project, file = activeFile;
  if (!await compile() || target !== project || file !== activeFile) return false;
  msg(`Loading ${asset.label}…`);
  try {
    if (!asset.projectFile && !componentBundles.has(asset.id)) componentBundles.set(asset.id, loadComponent(asset).catch(err => { componentBundles.delete(asset.id); throw err; }));
    const bundle = asset.projectFile ? null : await componentBundles.get(asset.id);
    if (target !== project) return false;
    if (file !== activeFile) { msg('Component insertion cancelled after switching source files'); return false; }
    // The user may have typed while the files loaded. Keep those edits and validate them first.
    if (!await compile() || target !== project || file !== activeFile) return false;
    const before = snapshot(), addedAssets = [];
    let entry = asset.projectFile ?? componentImports.get(asset.id);
    try {
      if (!entry || project.get(entry) == null) {
        const plan = componentPackage(project, asset, bundle, [...localMedia.keys()]); entry = plan.entry;
        for (const [path, text] of plan.files) project.set(path, text);
        for (const [path, blob] of plan.assets) {
          localMedia.set(path, new File([blob], path.split('/').pop(), { type: blob.type }));
          blobUrls[path] = URL.createObjectURL(blob); addedAssets.push(path);
        }
        componentImports.set(asset.id, entry);
      }
      const view = editingTimeline(), start = Math.max(0, Math.min(at.start ?? player.currentTime - localOrigin(), view.composition.duration - .05));
      const result = addDisplay(editor.value, { path: sourceRelativePath(entry, activeFile), module: asset.module, start, params: asset.params }, { bpm: timeline.composition.bpm });
      past.push(before); future.length = 0; internalEdit = true;
      editor.value = result.text;
      if (compile() !== true) throw new Error($('#message').textContent);
      tle.select(result.line); $('#mediacount').textContent = `(${localMedia.size})`;
      msg(`Added ${asset.label} · edit its parameters in the inspector`);
      return true;
    } catch (err) {
      if (past.at(-1) === before) past.pop();
      restore(before);
      for (const path of addedAssets) { URL.revokeObjectURL(blobUrls[path]); delete blobUrls[path]; localMedia.delete(path); }
      throw err;
    } finally { internalEdit = false; }
  } catch (err) { msg(`Could not add component: ${err.message}`, true); return false; }
}
const urlFor = source => blobUrls[source] ?? blobUrls[source.split('/').pop()] ?? new URL(source, baseUrl).href;
function refreshLibrary() {
  const by = new Map(), used = new Set();
  const put = (source, kind, extra = {}) => { if (kind && !by.has(source)) by.set(source, { id: `media:${source}`, source, name: source.split('/').pop(), kind, url: urlFor(source), ...extra }); };
  for (const c of timeline?.clips ?? []) if (c.source) { used.add(c.source); put(c.source, c.type === 'text' ? null : c.type, { origin: 'script' }); }
  for (const [path, f] of localMedia) put(path, kindOf(f.name) ?? f.type.split('/')[0], { origin: 'local', size: f.size });
  for (const f of folderMedia) put(f.path, f.kind, { origin: 'folder', size: f.size });
  const components = new Map();
  for (const component of timeline?.components ?? []) if (!components.has(component.file)) {
    const params = Object.fromEntries(Object.entries(component.params).map(([name, value]) => [name,
      typeof value === 'string' && /^\d+(?:\.\d+)?(?:ms|s|m|h|bars?)$/.test(value) ? { $time: value } : value]));
    components.set(component.file, { id: `component-project:${component.file}`, kind: 'component', projectFile: component.file,
      module: component.module.replace(/[^\w]/g, '_'), label: `Project: ${component.file.split('/').pop().replace(/\.qew$/, '')}`,
      sample: 'Project component', description: `Reuse ${component.file} with its own parameters`, duration: component.end - component.start, params });
  }
  library.setComponents([...COMPONENTS, ...components.values()]);
  library.setItems([...by.values()]);
  library.setUsed(used);
  $('#libcount').textContent = library.count ? `(${library.count})` : '';
}
async function loadFolderMedia() {
  if (project.local) return;
  const base = baseUrl;
  let list = [];
  if (!caps?.library && base === location.href) return; // a file opened from disk has no folder to list
  try {
    const res = await fetch(caps?.library ? api(`/api/library?base=${encodeURIComponent(mediaBase())}`) : new URL('library.json', base));
    if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) list = (await res.json()).files ?? [];
  } catch { /* no listing available: the library still shows the script's media and added files */ }
  if (base !== baseUrl) return; // another example was opened meanwhile
  folderMedia = list.filter(f => typeof f?.path === 'string' && f.kind);
  refreshLibrary();
}
const setTab = name => {
  const lib = name === 'library', live = name === 'live';
  $('aside').classList.toggle('show-library', lib); $('aside').classList.toggle('show-live', live);
  $('#library').hidden = !lib; $('#live-controls').hidden = !live;
  for (const tab of ['source', 'library', 'live']) $('#tab-' + tab).setAttribute('aria-selected', String(name === tab));
  try { localStorage.setItem('qew-studio-tab', name); } catch { /* storage blocked */ }
};
for (const tab of ['source', 'library', 'live']) $('#tab-' + tab).onclick = () => setTab(tab);
try { const saved = localStorage.getItem('qew-studio-tab'); if (['library', 'live'].includes(saved)) setTab(saved); } catch { /* storage blocked */ }

// --- export ----------------------------------------------------------------------------------------------
async function fetchAsset(source, output = null) {
  const media = output?.media ?? localMedia;
  const local = media.get(source) ?? media.get(source.split('/').pop());
  if (local) return new Uint8Array(await local.arrayBuffer());
  const res = await fetch(new URL(source, output?.baseUrl ?? baseUrl));
  if (!res.ok) throw new Error(`${source}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
const toDataUrl = (bytes, mime) => new Promise((ok, no) => {
  const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(new Blob([bytes], { type: mime }));
});
async function exportHtml(mode) {
  document.querySelector('.menu').open = false;
  let output;
  try {
    output = await prepareOutput($('#export-values').value);
    msg('Exporting…');
    const runtime = await bundleRuntime(p => fetch(new URL(`../${p}`, import.meta.url)).then(r => { if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.text(); }));
    const sources = collectSources(output.timeline).map(s => s.source);
    const bytes = new Map(), failed = [];
    await Promise.all(sources.map(async s => { try { bytes.set(s, await fetchAsset(s, output)); } catch (e) { failed.push(e.message); } }));
    if (failed.length) throw new Error(`missing media: ${failed.join('; ')}. Use “Add media” or fix the path.`);
    if (mode === 'single') {
      const assets = {};
      for (const s of sources) assets[s] = await toDataUrl(bytes.get(s), mimeOf(s));
      download(`${output.name}.html`, buildHtml({ timeline: output.timeline, assets, runtime }), 'text/html');
    } else {
      const map = assetPaths(sources, 'assets');
      const files = [{ name: 'index.html', data: new TextEncoder().encode(buildHtml({ timeline: rewriteSources(output.timeline, map), runtime })) }];
      for (const s of sources) files.push({ name: map[s], data: bytes.get(s) });
      download(`${output.name}.zip`, zip(files), 'application/zip');
    }
    msg('Exported ✓');
  } catch (e) { msg(`Export failed: ${e.message}`, true); } finally { output?.close(); }
}
$('#export-single').onclick = () => exportHtml('single');
$('#export-zip').onclick = () => exportHtml('zip');

// --- Web Audio mixer toggle ------------------------------------------------------------------------------
const mixerOk = !!(globalThis.AudioContext || globalThis.webkitAudioContext);
function setMixer(on, { reload = true } = {}) {
  on = on && mixerOk;
  $('#mixer').checked = on;
  if (player.hasAttribute('webaudio') === on) return;
  player.toggleAttribute('webaudio', on);
  try { localStorage.setItem('qew-studio-mixer', on ? '1' : '0'); } catch { /* storage blocked */ }
  if (reload && timeline) { const was = player.paused; loadPlayer(); if (!was) player.addEventListener('ready', () => player.play(), { once: true }); }
}
$('#mixer').onchange = e => { setMixer(e.target.checked); msg(e.target.checked ? 'Web Audio mixer on: audio clips are sample-accurate and pan works' : 'Web Audio mixer off: audio uses <audio> elements'); };
if (!mixerOk) { $('#mixerlabel').classList.add('na'); $('#mixer').disabled = true; $('#mixerlabel').title = 'Web Audio is not available in this browser'; }
else { let saved = null; try { saved = localStorage.getItem('qew-studio-mixer'); } catch { /* ignore */ } if (saved === '1') setMixer(true, { reload: false }); }

// --- thumbnails and render (need the `qew studio` server) ---------------------------------------------------
const api = path => new URL(path, location.href);
const mediaBase = () => new URL(baseUrl, location.href).pathname.replace(/[^/]*$/, '');
const request = (output, extra) => ({ source: output.source, sources: output.sources, variables: output.variables, base: new URL(output.baseUrl).pathname.replace(/[^/]*$/, ''), seed: /^\s*seed\s+daily/m.test(output.source) ? undefined : 'studio', ...extra });
let caps = null;
async function detectServer() {
  // GitHub Pages has no server: skip the probe there rather than log a 404 on every visit
  if (/^https?:$/.test(location.protocol) && !/\.github\.io$/.test(location.hostname)) {
    try {
      const res = await fetch(api('/api/capabilities'));
      if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) caps = await res.json();
    } catch { /* no server: everything that can run in the browser still works */ }
  }
  if (caps) $('#thumb-engine option[value=server]').disabled = !caps.thumb;
  if (caps?.library) loadFolderMedia(); // the server lists the real folder, not just the examples' library.json
  await detectRender();
}
async function errorText(res) { try { return (await res.json()).error ?? res.statusText; } catch { return res.statusText; } }
function showImage(box, blob) {
  const img = document.createElement('img'); img.alt = 'Thumbnail'; img.src = URL.createObjectURL(blob);
  box.replaceChildren(img); return img.src;
}
const fail = (box, text) => { const d = document.createElement('div'); d.className = 'err'; d.textContent = text; box.replaceChildren(d); };

let thumbUrl = null;
async function captureThumb() {
  const box = $('#thumb-result'), btn = $('#thumb-go');
  let output;
  btn.disabled = true; box.replaceChildren(Object.assign(document.createElement('span'), { className: 'hint', textContent: 'Rendering…' }));
  try {
    output = await prepareOutput($('#thumb-values').value);
    const format = $('#thumb-format').value, at = Math.min(+$('#thumb-at').value || 0, output.timeline.composition.duration - 0.001);
    let blob;
    if ($('#thumb-engine').value === 'server' && caps?.thumb) {
      const res = await fetch(api('/api/thumb'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request(output, { at, format })) });
      if (!res.ok) throw new Error(await errorText(res));
      blob = await res.blob();
    } else {
      blob = await paintStill(output.timeline, at, { type: `image/${format}`, baseUrl: output.baseUrl, assets: output.assets });
    }
    if (thumbUrl) URL.revokeObjectURL(thumbUrl);
    thumbUrl = showImage(box, blob);
    const a = $('#thumb-save'); a.href = thumbUrl; a.download = `${output.name}-${(+$('#thumb-at').value).toFixed(1)}s.${format === 'jpeg' ? 'jpg' : 'png'}`; a.hidden = false;
  } catch (e) { fail(box, e.message); $('#thumb-save').hidden = true; } finally { output?.close(); btn.disabled = false; }
}
$('#thumb').onclick = () => {
  if (!timeline) return;
  $('#thumb-at').value = (+player.currentTime.toFixed(2)); $('#thumb-at').max = timeline?.composition.duration ?? '';
  $('#thumbdlg').showModal(); captureThumb();
};
$('#thumb-go').onclick = captureThumb;

let renderAbort = null;
let support = { webm: null, mp4: null };                 // what this browser's WebCodecs can write
const QUALITY = { draft: { crf: 28, bpp: 0.03 }, standard: { crf: 20, bpp: 0.07 }, high: { crf: 14, bpp: 0.14 } };
const engineNotes = {
  browser: 'Renders here with your browser’s own video encoder: no install, works from static hosting and with “Add media” files. Keep this tab visible while it runs.',
  server: 'Renders on the machine running `qew studio` with headless Chrome and ffmpeg: pixel-exact, H.264/AAC everywhere. Media is read from the script’s folder on disk.',
};
function refreshRenderOptions() {
  const engine = $('#render-engine').value, fmt = $('#render-format');
  for (const o of fmt.options) o.disabled = engine === 'browser' ? !support[o.value] : false;
  if (fmt.selectedOptions[0]?.disabled) fmt.value = [...fmt.options].find(o => !o.disabled)?.value ?? fmt.value;
  $('#render-engine-note').textContent = engineNotes[engine];
  const note = engine === 'browser' && support.mp4 && !support.mp4.audio ? ' MP4 audio is not available in this browser; use WebM for sound.' : '';
  $('#render-engine-note').textContent += note;
  renderEstimate();
}
function renderEstimate() {
  if (!timeline) return;
  const fps = +$('#render-fps').value || 30, frames = Math.round(Math.min(timeline.composition.duration, timeline.composition.stopAt ?? Infinity) * fps);
  const lo = Math.max(1, Math.round(frames * 0.12 / 60 * 10) / 10), hi = Math.max(1, Math.round(frames * 0.3 / 60 * 10) / 10);
  $('#render-estimate').textContent = `${timeline.composition.width}×${timeline.composition.height} · ${frames} frames · ${$('#render-engine').value === 'server' ? `roughly ${lo}–${hi} min on a typical laptop` : 'speed depends on your device (often about real time or faster)'}`;
}
async function detectRender() {
  const w = timeline?.composition.width ?? 1280, h = timeline?.composition.height ?? 720;
  support = await videoSupport({ width: w, height: h, fps: timeline?.composition.fps ?? 30 }).catch(() => ({ webm: null, mp4: null }));
  const engine = $('#render-engine');
  engine.querySelector('option[value=browser]').disabled = !(support.webm || support.mp4);
  engine.querySelector('option[value=server]').disabled = !caps?.render;
  engine.value = !engine.querySelector('option[value=browser]').disabled ? 'browser' : caps?.render ? 'server' : 'browser';
  const any = support.webm || support.mp4 || caps?.render;
  $('#render').disabled = !any;
  $('#render').title = any ? 'Render the whole show to a video file' : 'This browser cannot encode video (WebCodecs); run `qew studio` for server rendering';
  refreshRenderOptions();
}
$('#render').onclick = async () => {
  if (!await compile()) return;
  await detectRender();
  $('#render-fps').value = timeline.composition.fps; renderEstimate();
  $('#render-result').replaceChildren(); $('#render-save').hidden = true; $('#render-bar').hidden = true;
  $('#render-go').hidden = false; $('#render-cancel').hidden = true;
  $('#renderdlg').showModal();
};
$('#render-fps').oninput = renderEstimate;
$('#render-engine').onchange = refreshRenderOptions;
$('#render-cancel').onclick = () => renderAbort?.abort();
$('#renderdlg').addEventListener('cancel', e => { if (renderAbort) e.preventDefault(); }); // Esc must not hide a running render
$('#render-close').onclick = () => renderAbort?.abort();

const RENDER_INPUTS = ['render-go', 'render-engine', 'render-format', 'render-fps', 'render-quality', 'render-audio', 'render-values'];
/** Server render: stream NDJSON progress, resolve to { url, ...info }. */
async function serverRender(opts, ui) {
  const res = await fetch(api('/api/render'), { method: 'POST', signal: opts.signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request(opts.output, { format: opts.format, fps: opts.fps, crf: QUALITY[opts.quality].crf, audio: opts.audio })) });
  if (!res.ok) throw new Error(await errorText(res));
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = '', done = null;
  const handle = line => {
    if (!line.trim()) return;
    const m = JSON.parse(line);
    if (m.type === 'progress') ui.progress(m.frame / m.frames, `Rendering frame ${m.frame} of ${m.frames} (${fmt(m.time)})`);
    else if (m.type === 'error') throw new Error(m.message);
    else if (m.type === 'done') done = m;
  };
  for (;;) {
    const { value, done: end } = await reader.read();
    if (value) { buf += dec.decode(value, { stream: true }); const lines = buf.split('\n'); buf = lines.pop(); lines.forEach(handle); }
    if (end) break;
  }
  handle(buf);
  if (!done) throw new Error('The server ended the render without a result');
  return { url: new URL(done.url, location.href).href, ...done };
}
/** Browser render: WebCodecs + built-in muxers; resolve to { url (blob:), ...info }. */
async function localRender(opts, ui) {
  const r = await browserRender(opts.output.timeline, {
    format: opts.format, fps: opts.fps, audio: opts.audio, baseUrl: opts.output.baseUrl, assets: opts.output.assets, signal: opts.signal,
    bitrate: Math.max(1e6, Math.min(25e6, opts.output.timeline.composition.width * opts.output.timeline.composition.height * (opts.fps ?? opts.output.timeline.composition.fps) * QUALITY[opts.quality].bpp)),
    onProgress: p => ui.progress(p.phase === 'video' ? p.frame / p.frames : p.phase === 'finish' ? 1 : 0, p.phase === 'audio' ? 'Mixing and encoding audio…' : p.phase === 'finish' ? 'Writing the file…' : `Rendering frame ${p.frame} of ${p.frames} (${fmt(p.time)})`),
  });
  return { url: URL.createObjectURL(r.blob), size: r.blob.size, frames: r.frames, fps: r.fps, width: r.width, height: r.height, audio: r.audio, warnings: r.warnings };
}
let renderBlobUrl = null;
$('#render-go').onclick = async () => {
  const box = $('#render-result'), bar = $('#render-bar'), format = $('#render-format').value, engine = $('#render-engine').value;
  renderAbort = new AbortController();
  for (const id of RENDER_INPUTS) $('#' + id).disabled = true;
  $('#render-cancel').hidden = false; $('#render-save').hidden = true; bar.hidden = false; bar.value = 0; box.replaceChildren();
  const status = Object.assign(document.createElement('div'), { className: 'hint', textContent: 'Starting…' }); box.append(status);
  const ui = { progress: (v, text) => { bar.value = v; status.textContent = text; } };
  let output;
  try {
    output = await prepareOutput($('#render-values').value);
    const opts = { output, format, fps: +$('#render-fps').value || undefined, quality: $('#render-quality').value, audio: $('#render-audio').checked, signal: renderAbort.signal };
    const done = await (engine === 'server' ? serverRender : localRender)(opts, ui);
    bar.value = 1;
    if (renderBlobUrl) { URL.revokeObjectURL(renderBlobUrl); renderBlobUrl = null; }
    if (engine === 'browser') renderBlobUrl = done.url;
    const video = Object.assign(document.createElement('video'), { src: done.url, controls: true });
    const info = Object.assign(document.createElement('div'), { className: 'hint', textContent: `${done.width}×${done.height} · ${done.frames} frames @ ${done.fps} fps · ${(done.size / 1048576).toFixed(1)} MB${done.audio ? ' · with audio' : ' · no audio'}${done.warnings?.length ? ` · ${done.warnings.length} warning(s): ${done.warnings.join('; ')}` : ''}` });
    box.replaceChildren(video, info);
    const a = $('#render-save'); a.href = done.url; a.download = `${output.name}.${format}`; a.hidden = false;
    msg('Render finished ✓');
  } catch (e) {
    bar.hidden = true;
    fail(box, e.name === 'AbortError' || /cancelled/.test(e.message) ? 'Render cancelled.' : e.message);
  } finally {
    output?.close();
    renderAbort = null; $('#render-cancel').hidden = true;
    for (const id of RENDER_INPUTS) $('#' + id).disabled = false;
    refreshRenderOptions();
  }
};

// Test hook: lets browser tests drive Studio without synthesizing clicks.
window.qewStudio = { editor: tle, history, player, compile, library, addLocalFiles, addComponent, get timeline() { return timeline; }, setSource, openSource, openProjectFiles, get project() { return project; }, get activeFile() { return activeFile; }, liveControls, liveValues, setLiveValue, restoreLiveValues, resetLiveValues, makeSourceDefaults, prepareOutput, get states() { return stateBook; } };
window.qewStudio.setMixer = setMixer; Object.defineProperty(window.qewStudio, 'server', { get: () => caps });
await loadExampleList();
const wanted = new URLSearchParams(location.search).get('example'); // deep link from the examples gallery
const first = EXAMPLES.find(e => e.file === wanted)?.file ?? EXAMPLES[0].file;
$('#examples').value = first;
// Hand-off from <qew-playground> ("Open in Studio"): same-origin localStorage (any size) or a #qew=… fragment. Treated as untrusted text.
const opened = await (async () => {
  const frag = parseFragment(location.hash);
  let text = null, base = null;
  if (location.hash === '#handoff') { const h = takeHandoff(localStorage); if (h) { text = h.source; base = h.base; } }
  else if (frag.enc) { try { text = await decodeSource(frag.enc); base = frag.base; } catch (e) { msg(`Could not open the shared composition: ${e.message}`, true); } }
  if (text == null) return false;
  let b = new URL('../../examples/', import.meta.url).href;
  try { if (base && new URL(base).origin === location.origin) b = new URL(base).href; } catch { /* keep the examples folder */ }
  window.history.replaceState(null, '', location.pathname + location.search);
  setSource(text, b);
  $('#exdesc').hidden = false; $('#exdesc').textContent = 'Opened from the Qew playground. Your edits are in the editor; nothing was uploaded.';
  return true;
})();
if (!opened) await loadExample(first);
detectServer();
