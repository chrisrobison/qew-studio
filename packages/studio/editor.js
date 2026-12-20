// Qew Studio: the visual timeline editor. Everything here is UI; every change is a text edit made by Qew Core's edit engine
// (core/edit.js) and handed to `apply(text, {line})`, so the .qew source stays the single source of truth.
import * as E from '../core/edit.js';
import { ANIMATABLE, EASINGS, animatedProps } from '../core/animation.js';
import { boxSpec } from '../runtime/layout.js';
import { APPLIES } from '../core/parser.js';
import { ASSET_MIME } from './library.js';

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(k => k != null && k !== false));
  return el;
};
const r2 = n => +Number(n).toFixed(2);
const timeIn = v => { v = String(v).trim(); return /^-?\d+(\.\d+)?$/.test(v) ? `${v}s` : v; };
const POSITIONS = ['center', 'top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];
const MEDIA_RE = { video: /\.(mp4|webm|mov|m4v)$/i, audio: /\.(mp3|wav|ogg|m4a|aac)$/i, image: /\.(png|jpe?g|gif|webp|svg)$/i };

/**
 * @param {object} o
 * @param {HTMLElement} o.timelineEl  where tracks are drawn
 * @param {HTMLElement} o.inspectorEl where the properties panel goes
 * @param {HTMLElement} o.toolbarEl
 * @param {() => object} o.getTimeline compiled timeline
 * @param {() => string} o.getText     current .qew text
 * @param {(text:string, info:{line?:number, label?:string}) => void} o.apply  replace the text and recompile (called for every edit)
 * @param {(t:number) => void} o.seek
 * @param {() => number} o.getTime     playhead
 * @param {(text:string, isError?:boolean) => void} o.notify
 * @param {() => string[]} [o.knownMedia] file names offered when adding media clips
 * @param {(id:string) => object|null} [o.getAsset] resolve a library tile's id (what a drag carries) to {kind, source|text, options, duration, label}
 * @param {(files:File[]) => Promise<object[]>} [o.onFiles] register media files dropped from the desktop; resolves to library assets
 * @param {{undo:Function, redo:Function, canUndo:Function, canRedo:Function}} o.history
 * @param {(line:number) => void} [o.reveal]  show a source line in the text editor
 */
export function createEditor(o) {
  const { timelineEl, inspectorEl, toolbarEl } = o;
  const expanded = new Set();
  let selected = null, zoom = 1, snapOn = true, drag = null;
  const bpm = () => o.getTimeline()?.composition.bpm ?? 85;
  const D = () => o.getTimeline().composition.duration;
  const tl = () => o.getTimeline();

  /** Run an edit; on success the app recompiles, on failure the message is shown and nothing changes. */
  function edit(fn, label, keepSelection = true) {
    try {
      const r = fn();
      if (r.line != null) selected = r.line;
      else if (!keepSelection) selected = null;
      o.apply(r.text, { line: r.line, label });
      return true;
    } catch (e) { if (e instanceof E.EditError || e.line) { o.notify(e.message, true); render(); return false; } throw e; }
  }
  const clipByLine = line => tl().clips.find(c => c.line === line && !c.file && !c.components?.length);
  const fadeEvents = () => {
    const seen = new Map();
    for (const c of tl().clips.filter(c => !c.file && !c.components?.length)) for (const a of c.automation) if (!seen.has(a.line)) seen.set(a.line, { ...a, track: c.track });
    return [...seen.values()];
  };
  const kindOfSelection = () => selected == null ? null : (E.outline(o.getText()).at(selected)?.kind ?? null);

  // --- relationships: which clips a clip's timing depends on, and which depend on it -----------------------------------
  function relations(line) {
    const text = o.getText(), names = E.eventNames(text), ol = E.outline(text);
    const byName = new Map(names.map(n => [n.name, n.line]));
    const refs = ln => E.timingPath(text, ln).map(b => byName.get(b.name)).filter(x => x != null);
    const dependsOn = refs(line), usedBy = [];
    for (const n of ol.nodes) if ((n.kind === 'clip' || n.kind === 'fade') && n.line !== line && refs(n.line).includes(line)) usedBy.push(n.line);
    return { dependsOn, usedBy };
  }

  // --- timeline drawing ------------------------------------------------------------------------------------------------
  function render() {
    if (!tl()) return;
    const d = D(), root = timelineEl, pct = v => `${v / d * 100}%`;
    const scrollLeft = root.scrollLeft;
    root.replaceChildren();
    const inner = h('div', { class: 'tlinner', style: `--zoom:${zoom}` });
    const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find(s => d / s <= 12 * zoom) ?? 600;
    const ticks = h('div', { class: 'ticks' });
    for (let s = 0; s <= d + 1e-9; s += step) ticks.append(h('span', { style: `left:${pct(s)}` }, `${+s.toFixed(2)}s`));
    ticks.onclick = e => o.seek(e.offsetX / ticks.clientWidth * d);
    inner.append(h('div', { class: 'ruler' }, h('span'), ticks));

    const rel = selected != null ? relations(selected) : { dependsOn: [], usedBy: [] };
    const events = fadeEvents();
    const tracks = [...tl().tracks].reverse();
    const ownTracks = tracks.filter(t => tl().clips.some(c => c.track === t.id && !c.components?.length));
    const drawTrack = (track, ti, owner = null, depth = 0) => {
      const clips = tl().clips.filter(c => c.track === track.id && (c.components?.at(-1) ?? null) === owner), lanes = [], lane = new Map();
      for (const c of clips) {
        let i = lanes.findIndex(end => end <= c.start + 1e-9);
        if (i < 0) { i = lanes.length; lanes.push(0); }
        lanes[i] = c.end; lane.set(c, i);
      }
      const evs = events.filter(a => a.track === track.id);
      const laneH = 25, barH = Math.max(1, lanes.length) * laneH + 2 + (evs.length ? 18 : 0);
      const bar = h('div', { class: 'bar', 'data-track': track.id, style: `height:${barH}px` });
      bar.onpointerdown = e => { if (e.target === bar) { select(null); const r = bar.getBoundingClientRect(); o.seek((e.clientX - r.left) / r.width * d); } };
      for (const c of clips) bar.append(clipEl(c, lane.get(c) * laneH + 2, pct, rel));
      for (let i = 0; i + 1 < clips.length; i++) { // outline overlaps (crossfades)
        const x = clips[i], y = clips[i + 1];
        if (y.start < x.end) bar.append(h('div', { class: 'overlap', title: `overlap ${r2(x.end - y.start)}s`, style: `left:${pct(y.start)};width:${pct(x.end - y.start)};top:2px` }));
      }
      for (const a of evs) bar.append(fadeEl(a, Math.max(1, lanes.length) * laneH + 2, pct));
      bar.append(h('div', { class: 'playhead' }));
      const up = h('button', { class: 'mini', title: 'Move track up (draws above)', disabled: ti === 0, onclick: () => moveTrack(track.id, +1) }, '▲');
      const down = h('button', { class: 'mini', title: 'Move track down', disabled: ti === ownTracks.length - 1, onclick: () => moveTrack(track.id, -1) }, '▼');
      const name = h('span', { class: 'tname', title: `${track.id} · ${track.kind} · layer ${track.layer} — double-click to rename`, ondblclick: () => renameTrack(track.id) }, h('span', { class: 'track-title' }, track.id), h('small', {}, `${track.kind} · layer ${track.layer}`));
      const external = owner || clips.every(c => c.file);
      if (external) bar.dataset.external = 'true';
      inner.append(h('div', { class: `trow${owner ? ' component-child' : ''}` }, h('div', { class: 'tlabel', style: `padding-left:${8 + depth * 14}px` }, name, !external && h('span', { class: 'tbtns' }, up, down)), bar));
      if (external) name.ondblclick = null;
      const animated = clips.find(c => c.line === selected && !c.file && !c.components?.length);
      if (animated) drawKeyframes(inner, animated, pct);
    };
    ownTracks.forEach((t, i) => drawTrack(t, i));
    const drawComponents = (parent = null, depth = 0) => {
      for (const c of tl().components ?? []) {
        if (c.parent !== parent) continue;
        const toggle = () => { expanded.has(c.id) ? expanded.delete(c.id) : expanded.add(c.id); selected = c.ownerFile ? null : c.line; render(); };
        const disclosure = h('button', { class: 'component-toggle', 'aria-expanded': String(expanded.has(c.id)), 'aria-label': `Expand ${c.name}`, onclick: toggle }, `${expanded.has(c.id) ? '▾' : '▸'} ${c.name}`);
        const bar = h('div', { class: 'bar component-bar', 'data-external': 'true', style: 'height:30px' });
        const clip = h('div', { class: 'component-clip', 'data-component': c.id, style: `left:${pct(c.start)};width:${pct(Math.max(.1, c.end - c.start))}`, title: `${c.file} · ${r2(c.start)}s → ${r2(c.end)}s · double-click to edit the source` }, c.file);
        clip.onclick = toggle;
        clip.ondblclick = () => o.openSource?.(c.file, 1, c.id);
        if (!c.ownerFile) clip.onpointerdown = e => beginDrag(e, clip, { ...c, component: true, fade: true }, 'move');
        bar.append(clip, h('div', { class: 'playhead' }));
        inner.append(h('div', { class: 'trow component-row', 'data-component-row': c.id }, h('div', { class: 'tlabel', style: `padding-left:${8 + depth * 14}px` }, disclosure), bar));
        if (expanded.has(c.id)) {
          tracks.filter(t => tl().clips.some(k => k.track === t.id && k.components?.at(-1) === c.id)).forEach((t, i) => drawTrack(t, i, c.id, depth + 1));
          drawComponents(c.id, depth + 1);
        }
      }
    };
    drawComponents();
    if (!tracks.length) inner.append(h('div', { class: 'tlempty' }, 'No clips yet. Use + Text / + Image / + Video / + Audio above, or type in the source.'));
    inner.append(h('div', { class: 'snapline', hidden: true }));
    root.append(inner);
    root.scrollLeft = scrollLeft;
    placePlayhead();
    renderToolbarState();
    renderInspector();
  }
  const placePlayhead = () => { if (!tl()) return; for (const n of timelineEl.querySelectorAll('.playhead')) n.style.left = `${o.getTime() / D() * 100}%`; };

  function clipEl(c, top, pct, rel) {
    const len = c.end - c.start, what = c.type === 'text' ? c.text : c.source?.split('/').pop();
    const el = h('div', { class: `clip ${c.type}${!c.file && !c.components?.length && c.line === selected ? ' sel' : ''}${rel.dependsOn.includes(c.line) ? ' dep' : ''}${rel.usedBy.includes(c.line) ? ' used' : ''}`, 'data-line': c.line,
      style: `left:${pct(c.start)};width:${pct(len)};top:${top}px`,
      title: [`line ${c.line}`, `${c.type} ${what}`, `${r2(c.start)}s → ${r2(c.end)}s (${r2(len)}s)`,
        c.transitions.in && `in: ${c.transitions.in.type} ${r2(c.transitions.in.duration)}s`, c.transitions.out && `out: ${c.transitions.out.type} ${r2(c.transitions.out.duration)}s`,
        'Drag to move · drag the edges to trim · double-click to show the source line'].filter(Boolean).join('\n') });
    for (const [k, tr] of Object.entries(c.transitions)) if (tr) el.append(h('div', { class: `tr ${k} ${tr.type}`, style: `width:${Math.min(100, tr.duration / len * 100)}%` }));
    for (const a of c.automation) {
      const w = Math.min(a.end, c.end) - a.start;
      el.append(h('div', { class: 'auto', style: `left:${(a.start - c.start) / len * 100}%;width:${w > 0 ? w / len * 100 : 0}%` }));
    }
    el.append(h('span', { class: 'lbl' }, `${what} · ${r2(len)}s`));
    el.append(h('i', { class: 'h left', 'data-h': 'left' }), h('i', { class: 'h right', 'data-h': 'right' }),
      h('b', { class: 'fh in', 'data-h': 'fadein', title: 'Drag to set the fade-in' }), h('b', { class: 'fh out', 'data-h': 'fadeout', title: 'Drag to set the fade (or crossfade) out' }));
    if (c.file || c.components?.length) {
      el.classList.add('external-clip');
      el.setAttribute('data-file', c.file ?? '');
      el.onpointerdown = e => { e.preventDefault(); e.stopPropagation(); o.openSource?.(c.file, c.line, c.components?.at(-1)); };
      el.querySelectorAll('.h,.fh').forEach(n => n.remove());
    } else {
      el.onpointerdown = e => beginDrag(e, el, c, e.target.dataset?.h ?? 'move');
      el.ondblclick = () => o.reveal?.(c.line);
    }
    return el;
  }
  function drawKeyframes(inner, c, pct) {
    for (const animation of c.animations ?? []) {
      const bar = h('div', { class: 'bar keyframe-lane', style: 'height:26px', 'data-property': animation.property });
      animation.keyframes.forEach((frame, index) => {
        if (frame.time < 0 || frame.time > c.end - c.start) return;
        const marker = h('button', { class: 'keyframe-marker', style: `left:${pct(c.start + frame.time)}`, 'data-index': index,
          title: `${animation.property} · ${frame.time}s · ${frame.easing}. Drag to change time; double-click to show source.`,
          'aria-label': `${animation.property} keyframe at ${frame.time}s`,
          onclick: () => o.seek(c.start + frame.time), ondblclick: () => o.reveal?.(frame.line) }, '◆');
        marker.onkeydown = e => {
          if (['Delete', 'Backspace'].includes(e.key)) {
            e.preventDefault(); e.stopPropagation(); edit(() => E.deleteKeyframe(o.getText(), c.line, animation.property, index), 'Delete keyframe');
            (timelineEl.querySelector(`.keyframe-lane[data-property="${animation.property}"] .keyframe-marker`) ?? inspectorEl.querySelector('.animation-add select'))?.focus();
          } else if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
            e.preventDefault(); e.stopPropagation();
            const step = (e.shiftKey ? .1 : 1 / tl().composition.fps) * (e.key === 'ArrowLeft' ? -1 : 1);
            const time = Math.max(0, Math.min(c.end - c.start, frame.time + step));
            edit(() => E.setKeyframe(o.getText(), c.line, animation.property, index, { time: E.fmtTime(time) }), 'Move keyframe');
            timelineEl.querySelector(`.keyframe-lane[data-property="${animation.property}"] .keyframe-marker[data-index="${index}"]`)?.focus();
          }
        };
        marker.onpointerdown = e => {
          if (e.button !== 0) return;
          e.preventDefault(); e.stopPropagation(); marker.focus();
          const x0 = e.clientX, pps = bar.getBoundingClientRect().width / D(); let time = frame.time, moved = false;
          const move = ev => {
            if (Math.abs(ev.clientX - x0) < 3 && !moved) return;
            moved = true;
            const candidate = snap(c.start + frame.time + (ev.clientX - x0) / pps, snapTargets(c.line), pps, ev.shiftKey).t - c.start;
            const lo = Math.max(0, (animation.keyframes[index - 1]?.time ?? -1) + .001);
            const hi = Math.min(c.end - c.start, (animation.keyframes[index + 1]?.time ?? Infinity) - .001);
            time = Math.max(lo, Math.min(hi, Math.round(candidate * 1000) / 1000));
            marker.style.left = pct(c.start + time); o.seek(c.start + time);
          };
          const clean = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); };
          const cancel = () => { clean(); render(); };
          const up = () => { clean(); if (moved) {
            edit(() => E.setKeyframe(o.getText(), c.line, animation.property, index, { time: E.fmtTime(time) }), 'Move keyframe');
            timelineEl.querySelector(`.keyframe-lane[data-property="${animation.property}"] .keyframe-marker[data-index="${index}"]`)?.focus();
          } else o.seek(c.start + time); };
          addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', cancel);
        };
        bar.append(marker);
      });
      bar.append(h('div', { class: 'playhead' }));
      inner.append(h('div', { class: 'trow animation-row' }, h('div', { class: 'tlabel' }, `↳ ${animation.property}`), bar));
    }
  }

  function fadeEl(a, top, pct) {
    const len = Math.max(0.05, a.end - a.start);
    const el = h('div', { class: `fadeev${a.line === selected ? ' sel' : ''}`, 'data-line': a.line, style: `left:${pct(a.start)};width:${pct(len)};top:${top}px`,
      title: `fade ${a.track} → ${a.to} over ${r2(a.end - a.start)}s  (line ${a.line})\nDrag to move · drag the right edge to change its length` },
      h('span', {}, `${a.property} → ${a.to}`), h('i', { class: 'h right', 'data-h': 'fadeover' }));
    el.onpointerdown = e => beginDrag(e, el, { ...a, fade: true }, e.target.dataset?.h ?? 'move');
    return el;
  }

  // --- snapping ---------------------------------------------------------------------------------------------------------
  function snapTargets(exceptLine) {
    const set = new Set([0, D(), r2(o.getTime())]);
    for (const c of tl().clips) if (c.line !== exceptLine) { set.add(c.start); set.add(c.end); }
    for (const a of fadeEvents()) if (a.line !== exceptLine) { set.add(a.start); set.add(a.end); }
    return [...set];
  }
  function snap(t, targets, pxPerSec, bypass) {
    if (!snapOn || bypass) return { t, hit: null };
    let best = null, dist = 7 / pxPerSec;
    for (const s of targets) if (Math.abs(s - t) < dist) { dist = Math.abs(s - t); best = s; }
    return { t: best ?? t, hit: best };
  }
  const showSnap = t => {
    const line = timelineEl.querySelector('.snapline'); if (!line) return;
    line.hidden = t == null; if (t == null) return;
    const inner = timelineEl.querySelector('.tlinner'), bar = timelineEl.querySelector('.bar').getBoundingClientRect(), ir = inner.getBoundingClientRect();
    line.style.left = `${bar.left - ir.left + t / D() * bar.width}px`;
  };

  // --- dragging ------------------------------------------------------------------------------------------------------------
  function beginDrag(e, el, c, mode) {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    if (c.line !== selected) { selected = c.line; for (const n of timelineEl.querySelectorAll('.sel')) n.classList.remove('sel'); el.classList.add('sel'); renderInspector(); renderToolbarState(); }
    const rect = el.parentElement.getBoundingClientRect();
    drag = { el, c, mode, x0: e.clientX, y0: e.clientY, pps: rect.width / D(), targets: snapTargets(c.line), moved: false, dt: 0, track: c.track };
    addEventListener('pointermove', onMove); addEventListener('pointerup', onUp, { once: true }); addEventListener('pointercancel', cancelDrag, { once: true });
  }
  function onMove(e) {
    const g = drag; if (!g) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.moved && Math.hypot(dx, dy) < 3) return;
    g.moved = true; g.el.classList.add('dragging');
    const { c, mode } = g, d = D(), len = c.end - c.start, pct = v => `${v / d * 100}%`;
    let hit = null;
    if (mode === 'move') {
      let ns = Math.max(0, c.start + dx / g.pps);
      const s1 = snap(ns, g.targets, g.pps, e.shiftKey), s2 = snap(ns + len, g.targets, g.pps, e.shiftKey);
      if (s1.hit != null) { ns = s1.t; hit = ns; } else if (s2.hit != null) { ns = s2.t - len; hit = s2.t; }
      g.dt = ns - c.start; g.el.style.transform = `translate(${g.dt * g.pps}px, ${c.fade ? 0 : dy}px)`;
      if (!c.fade) { // which track is the pointer over?
        const over = document.elementsFromPoint(e.clientX, e.clientY).find(n => n.classList?.contains('bar'));
        for (const b of timelineEl.querySelectorAll('.bar.target')) b.classList.remove('target');
        g.track = over?.dataset.track ?? c.track; if (g.track !== c.track) over.classList.add('target');
      }
    } else if (mode === 'left') {
      const s = snap(Math.max(0, Math.min(c.end - 0.05, c.start + dx / g.pps)), g.targets, g.pps, e.shiftKey); hit = s.hit; g.newStart = s.t;
      g.el.style.left = pct(s.t); g.el.style.width = pct(c.end - s.t);
    } else if (mode === 'right' || mode === 'fadeover') {
      const s = snap(Math.max(c.start + 0.05, c.end + dx / g.pps), g.targets, g.pps, e.shiftKey); hit = s.hit; g.newEnd = s.t;
      g.el.style.width = pct(s.t - c.start);
    } else if (mode === 'fadein' || mode === 'fadeout') {
      const v = Math.max(0, Math.min(len, mode === 'fadein' ? dx / g.pps + (c.transitions.in?.duration ?? 0) : -dx / g.pps + (c.transitions.out?.duration ?? 0)));
      g.fade = v;
      const cls = mode === 'fadein' ? 'in' : 'out';
      const bar = g.el.querySelector(`.tr.${cls}`) ?? g.el.appendChild(h('div', { class: `tr ${cls} fade` }));
      bar.style.width = `${v / len * 100}%`;
    }
    showSnap(hit);
  }
  function cancelDrag() { removeEventListener('pointermove', onMove); drag = null; showSnap(null); render(); }
  function onUp() {
    removeEventListener('pointermove', onMove);
    const g = drag; drag = null; showSnap(null);
    for (const b of timelineEl.querySelectorAll('.bar.target')) b.classList.remove('target');
    if (!g) return;
    if (!g.moved) { if (!g.c.component) select(g.c.line); return; }
    const { c, mode } = g, text = o.getText(), b = bpm(), tiny = v => Math.abs(v) < 0.0005;
    if (mode === 'move') {
      const trackChanged = !c.fade && g.track !== c.track;
      if (tiny(g.dt) && !trackChanged) { render(); return; }
      edit(() => {
        let t = text, line = c.line;
        if (trackChanged) t = E.setOption(t, line, 'on', g.track).text;
        if (!tiny(g.dt)) ({ text: t, line } = E.moveNode(t, line, g.dt, { bpm: b }));
        return { text: t, line };
      }, 'Move');
    } else if (mode === 'left') edit(() => E.trimClip(text, c, { start: g.newStart }, { bpm: b }), 'Trim start');
    else if (mode === 'right') edit(() => E.trimClip(text, c, { end: g.newEnd }, { bpm: b }), 'Trim end');
    else if (mode === 'fadein' || mode === 'fadeout') {
      const v = g.fade ?? 0, val = v < 0.05 ? null : E.fmtTime(v);
      const tr = mode === 'fadein' ? c.transitions.in : c.transitions.out;
      const key = tr?.type === 'crossfade' && mode === 'fadeout' ? 'crossfade' : mode === 'fadein' ? 'fadeIn' : 'fadeOut';
      edit(() => ({ text: E.setOption(text, c.line, key, val).text, line: c.line }), 'Fade');
    } else if (mode === 'fadeover') edit(() => ({ text: E.updateFade(text, c.line, { over: E.fmtTime(g.newEnd - c.start) }).text, line: c.line }), 'Fade length');
  }

  // --- actions ---------------------------------------------------------------------------------------------------------
  function select(line) { selected = line; render(); }
  function moveTrack(id, dir) { // dir +1 = up. Renumber layers so the new order is explicit.
    const editable = [...tl().tracks].filter(t => tl().clips.some(c => c.track === t.id && !c.file && !c.components?.length)).sort((a, b) => a.layer - b.layer);
    const order = editable.map(t => t.id);
    const i = order.indexOf(id), j = i + dir; if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    edit(() => { let t = o.getText(); order.forEach((name, index) => { const layer = tl().components?.length ? editable[index].layer : index; if (tl().tracks.find(x => x.id === name).layer !== layer) t = E.setTrackLayer(t, name, layer).text; }); return { text: t }; }, 'Reorder tracks');
  }
  function renameTrack(id) {
    const cell = [...timelineEl.querySelectorAll('.tname')].find(n => n.firstChild.textContent === id); if (!cell) return;
    const input = h('input', { class: 'inline', value: id, 'aria-label': 'Track name' });
    cell.replaceChildren(input); input.focus(); input.select();
    let finished = false;
    const done = ok => { if (finished) return; finished = true; const v = input.value.trim(); if (ok && v && v !== id) edit(() => E.renameTrack(o.getText(), id, v), 'Rename track'); else render(); };
    input.onkeydown = e => { if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); };
    input.onblur = () => done(true);
  }
  function addTrack() {
    let n = 1; while (tl().tracks.some(t => t.id === `track${n}`)) n++;
    edit(() => E.setTrackLayer(o.getText(), `track${n}`, Math.max(0, ...tl().tracks.map(t => t.layer)) + 1), 'Add track');
  }
  // The track a new clip of this type goes on: the selected clip's track if it fits, else the topmost visual track for text
  // and the first track of the right kind for everything else (undefined when there is none: the compiler then makes one).
  function defaultTrack(type) {
    const kind = type === 'audio' ? 'audio' : 'visual', sel = selected != null ? clipByLine(selected) : null;
    const ofKind = tl().tracks.filter(t => t.kind === kind), top = [...ofKind].sort((a, b) => b.layer - a.layer)[0]?.id;
    return (sel && ofKind.find(t => t.id === sel.track)?.id) ?? (type === 'text' ? top : ofKind[0]?.id);
  }
  function addClip(type) {
    const known = [...new Set([...tl().clips.filter(c => c.type === type).map(c => c.source), ...(o.knownMedia?.() ?? []).filter(f => MEDIA_RE[type]?.test(f))])];
    const track = defaultTrack(type);
    const start = Math.min(o.getTime(), Math.max(0, D() - 0.5));
    edit(() => E.addClip(o.getText(), { type, text: 'New text', source: known[0] ?? `media/${type}.${{ video: 'mp4', audio: 'mp3', image: 'jpg' }[type]}`, start, track, duration: type === 'text' ? 3 : 4 }, { bpm: bpm() }), `Add ${type}`);
  }
  /**
   * Add a library asset ({kind: image|video|audio|text|component, source | text, options, duration, label}) as a clip.
   * at.start defaults to the playhead; at.track is honoured only when its kind fits the asset (audio on audio tracks, the rest on visual ones).
   */
  function addAsset(a, at = {}) {
    if (a?.kind === 'component') return o.onComponent?.(a, { start: Math.max(0, at.start ?? o.getTime()) });
    a = o.assetForSource?.(a) ?? a;
    const type = a?.kind;
    if (!['image', 'video', 'audio', 'text'].includes(type)) return false;
    const kind = type === 'audio' ? 'audio' : 'visual';
    const track = (at.track && tl().tracks.find(t => t.id === at.track && t.kind === kind)?.id) ?? defaultTrack(type);
    const start = r2(Math.max(0, Math.min(at.start ?? o.getTime(), Math.max(0, D() - 0.5))));
    const duration = a.duration > 0 ? Math.max(0.5, r2(a.duration)) : type === 'text' ? 3 : 4;
    return edit(() => E.addClip(o.getText(), { type, text: a.text, source: a.source, start, track, duration, options: a.options }, { bpm: bpm() }), `Add ${a.label ?? a.name ?? type}`);
  }

  // --- drag and drop from the Library (or files from the desktop) onto the timeline ----------------------------------------
  const droppable = e => { const t = [...(e.dataTransfer?.types ?? [])]; return t.includes(ASSET_MIME) || (!!o.onFiles && t.includes('Files')); };
  /** Where a drop landed: the time under the pointer (snapped) and the track bar it is over, if any. */
  function dropPoint(e) {
    const bar = e.target?.closest?.('.bar');
    if (!bar) return { start: o.getTime(), track: undefined };
    const r = bar.getBoundingClientRect(), pps = r.width / D();
    const s = snap(Math.max(0, (e.clientX - r.left) / pps), snapTargets(null), pps, e.shiftKey);
    return { start: s.t, track: bar.dataset.track, hit: s.hit };
  }
  timelineEl.addEventListener('dragover', e => {
    if (!tl() || !droppable(e)) return;
    if (e.target?.closest?.('.bar')?.dataset.external) { e.dataTransfer.dropEffect = 'none'; return; }
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
    const bar = e.target?.closest?.('.bar');
    for (const b of timelineEl.querySelectorAll('.bar.target')) if (b !== bar) b.classList.remove('target');
    bar?.classList.add('target');
    showSnap(bar ? dropPoint(e).start : null);
  });
  const endDrop = () => { for (const b of timelineEl.querySelectorAll('.bar.target')) b.classList.remove('target'); showSnap(null); };
  timelineEl.addEventListener('dragleave', e => { if (!timelineEl.contains(e.relatedTarget)) endDrop(); });
  timelineEl.addEventListener('drop', async e => {
    if (!tl() || !droppable(e)) return;
    e.preventDefault();
    if (e.target?.closest?.('.bar')?.dataset.external) { endDrop(); return o.notify('Open the component source to add media to its tracks.'); }
    const at = dropPoint(e); endDrop();
    let list = [];
    const id = e.dataTransfer.getData(ASSET_MIME);
    if (id) { try { const a = o.getAsset?.(JSON.parse(id).id); if (a) list = [a]; } catch { /* not ours */ } }
    else if (e.dataTransfer.files?.length) {
      try { list = await o.onFiles([...e.dataTransfer.files]); } catch (err) { return o.notify(`Could not add the dropped files: ${err.message}`, true); }
    }
    let t = at.start;
    for (const a of list) { if (!await addAsset(a, { start: t, track: at.track })) break; t += a.duration > 0 ? a.duration : 4; }
  });
  function addFade() {
    const sel = selected != null ? clipByLine(selected) : null, track = sel?.track ?? tl().tracks.at(-1)?.id;
    if (!track) return o.notify('Add a clip first; a fade needs a track', true);
    edit(() => E.addFade(o.getText(), { start: Math.min(o.getTime(), D()), track, to: 0, over: '1s' }, { bpm: bpm() }), 'Add fade');
  }
  function split() {
    const c = selected != null ? clipByLine(selected) : null; if (!c) return o.notify('Select a clip to split', true);
    edit(() => E.splitClip(o.getText(), c, o.getTime(), { bpm: bpm() }), 'Split');
  }
  const duplicate = () => selected != null ? edit(() => E.duplicateNode(o.getText(), selected), 'Duplicate') : o.notify('Select something to duplicate', true);
  const remove = () => selected != null ? edit(() => E.deleteNode(o.getText(), selected), 'Delete', false) : o.notify('Select something to delete', true);
  function nudge(dir, big) {
    if (selected == null) return;
    const step = (big ? 1 : 1 / Math.max(10, tl().composition.fps)) * dir;
    edit(() => E.moveNode(o.getText(), selected, step, { bpm: bpm() }), 'Nudge');
  }

  // --- toolbar --------------------------------------------------------------------------------------------------------
  const btn = (label, title, fn) => h('button', { class: 'tool', title, onclick: fn }, label);
  const tb = {};
  function buildToolbar() {
    tb.undo = btn('↶', 'Undo (Ctrl/⌘+Z)', () => o.history.undo()); tb.redo = btn('↷', 'Redo (Ctrl/⌘+Shift+Z)', () => o.history.redo());
    tb.split = btn('Split', 'Split the selected clip at the playhead (S)', split); tb.dup = btn('Duplicate', 'Duplicate (Ctrl/⌘+D)', duplicate); tb.del = btn('Delete', 'Delete the selection (Delete)', remove);
    const snapBox = h('input', { type: 'checkbox', checked: true, onchange: e => { snapOn = e.target.checked; } });
    const zoomIn = h('input', { type: 'range', min: 1, max: 24, step: 0.5, value: 1, 'aria-label': 'Zoom', oninput: e => { zoom = +e.target.value; render(); } });
    toolbarEl.replaceChildren(tb.undo, tb.redo, h('span', { class: 'sep' }),
      btn('+ Text', 'Add a text clip at the playhead', () => addClip('text')), btn('+ Image', 'Add an image clip at the playhead', () => addClip('image')),
      btn('+ Video', 'Add a video clip at the playhead', () => addClip('video')), btn('+ Audio', 'Add an audio clip at the playhead', () => addClip('audio')),
      btn('+ Fade', 'Add a fade (volume or opacity ramp) for the selected clip’s track', addFade), btn('+ Track', 'Add an empty track', addTrack), h('span', { class: 'sep' }),
      tb.split, tb.dup, tb.del, h('span', { class: 'sep' }),
      h('label', { class: 'check', title: 'Snap to clip edges, the playhead and the ends (hold Shift to bypass)' }, snapBox, ' Snap'),
      h('label', { class: 'check zoom' }, 'Zoom ', zoomIn));
  }
  function renderToolbarState() {
    const kind = kindOfSelection(), isClip = kind === 'clip';
    tb.undo.disabled = !o.history.canUndo(); tb.redo.disabled = !o.history.canRedo();
    tb.split.disabled = !isClip; tb.dup.disabled = !(isClip || kind === 'fade'); tb.del.disabled = selected == null || !kind;
  }

  // --- inspector ---------------------------------------------------------------------------------------------------
  function renderInspector() {
    inspectorEl.replaceChildren();
    if (!tl()) return;
    const kind = kindOfSelection(), clip = selected != null && kind === 'clip' ? clipByLine(selected) : null;
    const component = selected != null && kind === 'display' ? tl().components?.find(c => c.line === selected && !c.ownerFile) : null;
    if (component) return componentInspector(component);
    if (clip) return clipInspector(clip);
    if (kind === 'fade') return fadeInspector();
    return showInspector();
  }
  const row = (label, input, hint) => h('label', { class: 'frow' }, h('span', {}, label), input, hint && h('small', {}, hint));
  const commitInput = (el, fn) => { el.addEventListener('change', () => fn(el.value.trim())); if (el.tagName === 'INPUT') el.addEventListener('keydown', e => { if (e.key === 'Enter') el.blur(); }); return el; };
  const textInput = (value, fn, ph = '', list) => commitInput(h('input', { type: 'text', value: value ?? '', placeholder: ph, list }), fn);
  const selectInput = (value, options, fn) => { const s = h('select', {}, options.map(([v, t]) => h('option', { value: v }, t ?? v))); s.value = value; s.onchange = () => fn(s.value); return s; };
  const relList = (title, lines, name) => lines.length ? h('div', { class: 'rels' }, h('small', {}, title + ':'), ...lines.map(ln => h('a', { href: '#', onclick: e => { e.preventDefault(); select(ln); } }, name(ln)))) : null;

  function componentInspector(c) {
    const node = E.outline(o.getText()).at(c.line), block = E.timingPath(o.getText(), c.line).at(-1);
    inspectorEl.append(h('div', { class: 'ihead' }, h('b', {}, `Component ${c.name}`), h('small', {}, c.file)),
      h('div', { class: 'hint' }, 'Instance timing and parameters belong to this file. Editing the shared source updates every instance.'),
      h('button', { onclick: () => o.openSource?.(c.file, 1, c.id) }, 'Open source'),
      block && timingEditor(block, node.parent));
    const params = node.children.filter(n => n.toks[0]?.text === 'param');
    for (const p of params) inspectorEl.append(row(p.toks[1].text, textInput(p.toks[2].text,
      value => edit(() => E.setDisplayParam(o.getText(), c.line, p.toks[1].text, value || null), 'Set parameter')), 'Qew value; quote text. Empty uses the default.'));
    const name = h('input', { placeholder: 'Parameter name', 'aria-label': 'Parameter name' });
    const value = h('input', { placeholder: '"Value"', 'aria-label': 'Parameter value' });
    inspectorEl.append(h('div', { class: 'component-params' }, name, value, h('button', { onclick: () => {
      if (name.value.trim() && value.value.trim()) edit(() => E.setDisplayParam(o.getText(), c.line, name.value.trim(), value.value.trim()), 'Set parameter');
    } }, 'Set parameter')));
  }

  function clipInspector(c) {
    const text = o.getText(), ex = E.explicitOptions(text, c.line), node = E.outline(text).at(c.line);
    const ok = k => !APPLIES[k] || APPLIES[k].includes(c.type);
    const set = (key, v, label) => edit(() => ({ text: E.setOption(o.getText(), c.line, key, v).text, line: c.line }), label ?? `Set ${key}`);
    const optField = (key, label, { kind = 'number', ph, hint, options } = {}) => {
      if (!ok(key)) return null;
      const cur = ex[key] === undefined || ex[key] === true ? '' : ex[key];
      const parse = v => v === '' ? null : kind === 'time' ? timeIn(v) : kind === 'number' ? (Number.isFinite(+v) ? +v : v) : v;
      if (kind === 'select') return row(label, selectInput(cur, [['', `default (${ph})`], ...options.map(x => [x])], v => set(key, v || null)), hint);
      return row(label, commitInput(h('input', { type: 'text', value: cur, placeholder: ph != null ? String(ph) : '', 'data-key': key }), v => set(key, parse(v))), hint);
    };
    const flag = key => ok(key) && h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: ex[key] !== undefined, 'data-key': key, onchange: e => set(key, e.target.checked || null) }), ' ' + key[0].toUpperCase() + key.slice(1));
    const secs = x => `${r2(x)}s`, rel = relations(c.line);
    const lineName = ln => { const k = clipByLine(ln); return k ? `${k.type} ${k.type === 'text' ? '“' + k.text + '”' : k.source?.split('/').pop()}` : `line ${ln}`; };
    const sections = [h('div', { class: 'ihead' }, h('b', {}, `${c.type} clip`), h('small', {}, `line ${c.line} · ${secs(c.start)} → ${secs(c.end)}`))];

    sections.push(h('details', { open: true }, h('summary', {}, 'Content'),
      c.type === 'text' ? row('Text', commitInput(h('textarea', { rows: 2, 'data-key': 'content' }, c.text ?? ''), v => edit(() => ({ text: E.setClipContent(o.getText(), c.line, v).text, line: c.line }), 'Edit text')))
        : row('File', textInput(c.source, v => edit(() => ({ text: E.setClipContent(o.getText(), c.line, v).text, line: c.line }), 'Change file'), '', 'sources')),
      h('datalist', { id: 'sources' }, [...new Set([...tl().clips.map(k => k.source).filter(Boolean), ...(o.knownMedia?.() ?? [])])].map(s => h('option', { value: s }))),
      row('Track', textInput(c.track, v => v && set('on', v, 'Change track'), '', 'tracknames'), 'A new name creates a track'),
      h('datalist', { id: 'tracknames' }, tl().tracks.map(t => h('option', { value: t.id }))),
      row('Name', textInput(ex.as ?? '', v => set('as', v || null, 'Name clip'), 'e.g. intro'), 'Lets other clips start relative to this one')));

    const blk = E.timingPath(text, c.line).at(-1);
    sections.push(h('details', { open: true }, h('summary', {}, 'Timing'),
      blk ? timingEditor(blk, node.parent) : h('div', { class: 'hint' }, 'This clip is at the top level of the script (starts at 0 s). Drag it to place it in time.'),
      row('Duration', commitInput(h('input', { type: 'text', value: ex.duration ?? '', placeholder: secs(c.end - c.start), 'data-key': 'duration' }), v => set('duration', v ? timeIn(v) : null)), 'e.g. 4s, 500ms, 2 bars'),
      relList('Starts relative to', rel.dependsOn, lineName), relList('Others start relative to this', rel.usedBy, lineName)));

    const fx = /in\s+(\S+)/.exec(ex.fade ?? '')?.[1] ?? '', fo = /out\s+(\S+)/.exec(ex.fade ?? '')?.[1] ?? '';
    sections.push(h('details', { open: true }, h('summary', {}, 'Fades & transitions'),
      row('Fade in', commitInput(h('input', { type: 'text', value: fx, placeholder: 'none', 'data-key': 'fadeIn' }), v => set('fadeIn', v ? timeIn(v) : null))),
      row('Fade out', commitInput(h('input', { type: 'text', value: fo, placeholder: 'none', 'data-key': 'fadeOut' }), v => set('fadeOut', v ? timeIn(v) : null))),
      optField('crossfade', 'Crossfade into next', { kind: 'time', ph: 'none', hint: 'Overlaps the next clip on this track' }),
      optField('curve', 'Fade curve', { kind: 'select', options: ['linear', 'equal-power'], ph: 'linear', hint: 'equal-power keeps loudness steady across a crossfade' })));

    const look = [
      c.type === 'text' && [optField('size', 'Size', { ph: 'auto', hint: 'px at the frame height' }), optField('color', 'Color', { kind: 'text', ph: '#ffffff' }), optField('font', 'Font', { kind: 'text', ph: 'system' }),
        optField('weight', 'Weight', { kind: 'text', ph: 'normal', hint: 'normal, bold or 100–900' }), flag('italic'), outlineEditor(ex, set)],
      c.type !== 'audio' && [positionEditor(ex, set), optField('opacity', 'Opacity', { ph: '1', hint: '0–1' }), optField('scale', 'Scale', { ph: '1' }), optField('rotation', 'Rotation', { ph: '0', hint: 'degrees' })],
      (c.type === 'image' || c.type === 'video') && [optField('fit', 'Fit', { kind: 'select', options: ['cover', 'contain', 'fill'], ph: 'cover' }), optField('width', 'Width', { kind: 'text', ph: 'full', hint: 'e.g. 40% or 400' }), optField('height', 'Height', { kind: 'text', ph: 'full' })],
    ].flat(2).filter(Boolean);
    if (look.length) sections.push(h('details', { open: true }, h('summary', {}, 'Appearance'), ...look));
    if (c.type !== 'audio') sections.push(animationInspector(c));
    if (c.type === 'video' || c.type === 'audio') {
      sections.push(h('details', { open: true }, h('summary', {}, 'Sound'), optField('volume', 'Volume', { ph: '1', hint: '0–1' }), optField('pan', 'Pan', { ph: '0', hint: '−1 left … 1 right' }), flag('loop')));
      sections.push(h('details', {}, h('summary', {}, 'Media'), optField('from', 'Start at (in-point)', { kind: 'time', ph: '0s' }), optField('rate', 'Speed', { ph: '1', hint: '0.25–4' })));
    }
    sections.push(h('div', { class: 'iactions' }, h('button', { onclick: () => o.reveal?.(c.line) }, 'Show in source'), h('button', { onclick: duplicate }, 'Duplicate'), h('button', { class: 'danger', onclick: remove }, 'Delete')));
    inspectorEl.append(...sections);
  }

  function animationInspector(c) {
    const section = h('details', { open: true, class: 'animation-inspector' }, h('summary', {}, 'Animation'),
      h('div', { class: 'hint' }, 'Times are relative to this clip. Easing controls the segment arriving at a keyframe.'));
    const ol = E.outline(o.getText());
    for (const animation of c.animations ?? []) {
      const property = animation.property, source = ol.at(c.line).children.find(n => n.kind === 'animation' && n.toks[1]?.text === property);
      const group = h('fieldset', { 'data-animation': property }, h('legend', {}, property));
      animation.keyframes.forEach((frame, index) => {
        const toks = source.children[index].toks.map(t => t.text), count = property === 'position' ? 3 : 2;
        const update = changes => edit(() => E.setKeyframe(o.getText(), c.line, property, index, changes), 'Edit keyframe');
        const value = textInput(toks.slice(1, count).join(' '), v => {
          const parts = v.split(/\s+/);
          const parsed = property === 'position' ? { x: parseFloat(parts[0]), y: parseFloat(parts[1]) } : +v;
          if (property === 'position' && (parts.length !== 2 || parts.some(p => !/^-?(?:\d+\.?\d*|\.\d+)%?$/.test(p)))) return o.notify('Position needs X% Y%', true);
          if (property !== 'position' && (!v || !Number.isFinite(parsed))) return o.notify('Enter a finite number', true);
          update({ value: parsed });
        });
        value.dataset.frameValue = index;
        const time = textInput(toks[0], v => update({ time: timeIn(v) })); time.dataset.frameTime = index;
        const easing = selectInput(frame.easing, EASINGS.map(e => [e]), v => update({ easing: v })); easing.dataset.frameEasing = index;
        group.append(h('div', { class: 'keyframe-fields', 'data-index': index },
          row('Time', time), row(property === 'position' ? 'X% Y%' : 'Value', value), row('Easing', easing),
          h('button', { title: 'Seek to keyframe', onclick: () => o.seek(c.start + frame.time) }, 'Seek'),
          h('button', { title: 'Delete keyframe', onclick: () => edit(() => E.deleteKeyframe(o.getText(), c.line, property, index), 'Delete keyframe') }, '×')));
      });
      group.append(h('button', { onclick: () => edit(() => E.removeAnimation(o.getText(), c.line, property), 'Remove animation') }, 'Remove animation'));
      section.append(group);
    }
    const property = selectInput('position', ANIMATABLE.filter(p => p !== 'position' || !c.props.scroll).map(p => [p]), () => {});
    section.append(h('div', { class: 'animation-add' }, property, h('button', { class: 'add-keyframe', onclick: () => {
      const key = property.value, time = Math.round(Math.max(0, Math.min(c.end - c.start, o.getTime() - c.start)) * 1000) / 1000;
      const props = animatedProps(c, time), animation = c.animations?.find(a => a.property === key);
      let value = props[key] ?? (key === 'scale' || key === 'opacity' ? 1 : 0);
      if (key === 'position' && !animation) {
        const spec = boxSpec(c, tl().composition);
        value = spec.full ? { x: 50, y: 50 } : { x: spec.anchor.x / tl().composition.width * 100, y: spec.anchor.y / tl().composition.height * 100 };
      }
      const existing = animation?.keyframes.findIndex(f => Math.abs(f.time - time) < .0005) ?? -1;
      if (existing >= 0) return o.notify('A keyframe already exists at this time. Edit its value below.');
      const index = animation ? animation.keyframes.filter(f => f.time < time).length : 0;
      edit(() => E.addKeyframe(o.getText(), c.line, key, { time: E.fmtTime(time), value, easing: 'linear' }, { bpm: bpm(), index }), 'Add keyframe');
    } }, '+ Keyframe at playhead')));
    return section;
  }

  /** The editor for one `at` / `after` / `with` / `every` block header. */
  function timingEditor(info, blockNode) {
    const shared = blockNode ? blockNode.children.length : 1, line = info.line;
    const names = E.eventNames(o.getText()).filter(n => n.line !== selected);
    const apply = spec => edit(() => ({ text: E.setBlockTiming(o.getText(), line, spec).text, line: selected }), 'Change timing');
    const mode = info.mode;
    if (mode === 'every') return h('div', { class: 'hint' }, `Repeats every ${info.time}. Edit the block’s header in the source to change the interval.`);
    const MODES = [['at', 'at a time'], ['after', 'after a clip ends'], ['with', 'with a clip (same start)'], ['edge', 'at a clip’s start / end']];
    const cur = { mode, time: info.time, name: info.name ?? names[0]?.name, edge: info.edge ?? 'end', sign: info.sign ?? 1, offset: info.offset };
    const out = [row('Starts', selectInput(mode, MODES, m => {
      const next = { ...cur, mode: m };
      if (m === 'at') next.time = cur.time ?? E.fmtTime(clipByLine(selected)?.start ?? 0, { bpm: bpm() });
      else if (!next.name) { render(); return o.notify('Name another clip first (give it a name in its Content section)', true); }
      apply(next);
    }))];
    if (mode === 'at') out.push(row('Time', commitInput(h('input', { type: 'text', value: info.time, 'data-key': 'at' }), v => v && apply({ ...cur, time: timeIn(v) })), 'seconds, or e.g. 4 bars'));
    else {
      out.push(row('Clip', selectInput(cur.name ?? '', names.length ? names.map(n => [n.name]) : [['', 'no named clips']], v => apply({ ...cur, name: v }))));
      if (mode === 'edge') out.push(row('Edge', selectInput(cur.edge, [['start'], ['end']], v => apply({ ...cur, edge: v }))));
      out.push(row('Offset', commitInput(h('input', { type: 'text', value: info.offset ? `${info.sign < 0 ? '-' : '+'}${info.offset}` : '', placeholder: '0s', 'data-key': 'offset' }), v => {
        const m = /^([+-])?\s*(.+)$/.exec(v); apply({ ...cur, sign: m?.[1] === '-' ? -1 : 1, offset: m ? timeIn(m[2]) : null });
      }), '+1s later, -500ms earlier'));
    }
    if (shared > 1) out.push(h('div', { class: 'hint warn' }, `This timing is shared with ${shared - 1} other item${shared > 2 ? 's' : ''}. `, h('button', { class: 'mini2', onclick: () => edit(() => E.moveNode(o.getText(), selected, 0, { bpm: bpm() }), 'Detach') }, 'Give this its own timing')));
    return h('div', {}, ...out);
  }
  function positionEditor(ex, set) {
    const raw = ex.position === undefined ? '' : String(ex.position), pct = /^(-?[\d.]+)%\s+(-?[\d.]+)%$/.exec(raw);
    const sel = selectInput(pct ? 'custom' : raw, [['', 'default (center)'], ...POSITIONS.map(p => [p]), ['custom', 'custom % …']], v => v === 'custom' ? set('position', { x: 50, y: 50 }) : set('position', v || null));
    return [row('Position', sel), pct && h('div', { class: 'frow two' }, h('span', {}, 'X / Y %'),
      commitInput(h('input', { type: 'text', value: pct[1] }), v => set('position', { x: +v, y: +pct[2] })), commitInput(h('input', { type: 'text', value: pct[2] }), v => set('position', { x: +pct[1], y: +v })))];
  }
  function outlineEditor(ex, set) {
    const m = /^"?([^"\s]+)"?\s*([\d.]+)?$/.exec(ex.outline ?? '') ?? [], on = ex.outline !== undefined;
    return [h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: on, onchange: e => set('outline', e.target.checked ? { color: '#000000', width: 2 } : null) }), ' Outline'),
      on && h('div', { class: 'frow two' }, h('span', {}, 'Outline color / width'),
        commitInput(h('input', { type: 'text', value: m[1] ?? '#000000' }), v => set('outline', { color: v || '#000000', width: +(m[2] ?? 2) })),
        commitInput(h('input', { type: 'text', value: m[2] ?? '2' }), v => set('outline', { color: m[1] ?? '#000000', width: +v || 2 })))];
  }

  function fadeInspector() {
    const a = fadeEvents().find(x => x.line === selected), ol = E.outline(o.getText()), node = ol.at(selected);
    const t = node.toks.map(x => x.text), update = (patch, label = 'Edit fade') => edit(() => ({ text: E.updateFade(o.getText(), selected, patch).text, line: selected }), label);
    const k = t.findIndex((x, i) => i >= 5 && x === 'as'), blk = E.timingPath(o.getText(), selected).at(-1);
    inspectorEl.append(h('div', { class: 'ihead' }, h('b', {}, 'fade'), h('small', {}, `line ${selected}${a ? ` · ${r2(a.start)}s → ${r2(a.end)}s` : ''}`)),
      h('details', { open: true }, h('summary', {}, 'Fade automation'),
        row('Track', selectInput(t[1].replace(/^"|"$/g, ''), tl().tracks.map(x => [x.id]), v => update({ track: v }))),
        row('Level to', commitInput(h('input', { type: 'text', value: t[3], 'data-key': 'to' }), v => update({ to: v })), '0–1: volume on audio tracks, opacity on visual'),
        row('Over', commitInput(h('input', { type: 'text', value: t[5], 'data-key': 'over' }), v => update({ over: timeIn(v) }))),
        row('Name', commitInput(h('input', { type: 'text', value: k >= 0 ? t[k + 1] : '', placeholder: 'optional' }), v => update({ name: v || null })))),
      blk ? h('details', { open: true }, h('summary', {}, 'Timing'), timingEditor(blk, node.parent)) : null,
      h('div', { class: 'iactions' }, h('button', { onclick: () => o.reveal?.(selected) }, 'Show in source'), h('button', { onclick: duplicate }, 'Duplicate'), h('button', { class: 'danger', onclick: remove }, 'Delete')));
  }

  /** Nothing selected: the show's settings and pools. */
  function showInspector() {
    const c = tl().composition, ol = E.outline(o.getText());
    const setting = (key, v) => edit(() => E.setSetting(o.getText(), key, v), `Set ${key}`);
    const pools = ol.root.children.filter(n => n.kind === 'pool');
    const poolFields = pools.map(p => {
      const name = p.toks[1].text, items = p.children.map(n => { const s = n.toks[0].text; try { return s.startsWith('"') ? JSON.parse(s) : s; } catch { return s; } });
      return h('div', { class: 'pool' }, h('div', { class: 'ihead' }, h('b', {}, `pool ${name}`), h('button', { class: 'mini2', onclick: () => edit(() => E.deletePool(o.getText(), name), 'Delete pool', false) }, 'Delete')),
        commitInput(h('textarea', { rows: Math.min(8, items.length + 1), 'data-pool': name }, items.join('\n')), v => edit(() => E.setPool(o.getText(), name, v.split('\n').map(s => s.trim()).filter(Boolean)), 'Edit pool')),
        h('small', {}, `One item per line. Clips use it with “choose ${name}”.`));
    });
    inspectorEl.append(
      h('div', { class: 'ihead' }, h('b', {}, 'Show'), h('small', {}, 'Select a clip to edit it')),
      !o.isComponent?.() && h('details', { open: true }, h('summary', {}, 'Composition'),
        row('Title', textInput(c.title, v => setting('show', v))), row('Size', textInput(`${c.width}x${c.height}`, v => setting('size', v)), 'e.g. 1920x1080, 1080x1920'),
        row('Frame rate', textInput(String(c.fps), v => setting('fps', v))), row('Duration', textInput(`${r2(c.duration)}s`, v => setting('duration', timeIn(v)))),
        row('Tempo (bpm)', textInput(String(c.bpm), v => setting('bpm', v)), 'used by “bars” times')),
      h('details', { open: !!pools.length }, h('summary', {}, `Pools (${pools.length})`), ...poolFields,
        h('button', { class: 'mini2', onclick: () => { let n = 1; while (pools.some(p => p.toks[1].text === `pool${n}`)) n++; edit(() => E.setPool(o.getText(), `pool${n}`, ['first.jpg']), 'Add pool'); } }, '+ Add pool')));
  }

  // --- keyboard -----------------------------------------------------------------------------------------------------
  function onKey(e) {
    const t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (typing || !tl()) return;
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
    if (mod && key === 'z') { e.preventDefault(); e.shiftKey ? o.history.redo() : o.history.undo(); }
    else if (mod && key === 'y') { e.preventDefault(); o.history.redo(); }
    else if (mod && key === 'd') { e.preventDefault(); duplicate(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selected != null) { e.preventDefault(); remove(); }
    else if (key === 's' && !mod && selected != null) { e.preventDefault(); split(); }
    else if (e.key === 'ArrowLeft' && selected != null) { e.preventDefault(); nudge(-1, e.shiftKey); }
    else if (e.key === 'ArrowRight' && selected != null) { e.preventDefault(); nudge(1, e.shiftKey); }
    else if (e.key === 'Escape' && selected != null) select(null);
  }
  addEventListener('keydown', onKey);
  buildToolbar();

  return { render, placePlayhead, select, get selected() { return selected; }, set selected(l) { selected = l; },
    ops: { addClip, addAsset, addFade, split, duplicate, remove, addTrack, moveTrack, renameTrack } };
}
