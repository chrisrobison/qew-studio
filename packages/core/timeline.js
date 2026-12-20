// Qew Core, stage 2: events -> the normalized, renderer-independent timeline (see SPEC.md §5).
// Resolves clip lifetimes (explicit duration, replacement on a track, crossfade overlap, stop),
// transitions, track layering and fade automation. Output is plain JSON.
import { parse } from './parser.js';
import { compile } from './compiler.js';

export const TIMELINE_FORMAT = 'qew-timeline';
export const TIMELINE_VERSION = '0.5';
const EPS = 1e-9;

const DEFAULTS = {
  audio: { volume: 1, loop: false, from: 0, rate: 1, pan: 0, curve: 'linear' },
  video: { volume: 1, loop: false, from: 0, rate: 1, curve: 'linear', opacity: 1, fit: 'cover', position: 'center', width: null, height: null },
  image: { opacity: 1, fit: 'contain', position: 'center', width: null, height: null },
  text: { opacity: 1, size: 48, color: '#ffffff', position: 'center', font: null, weight: 700, italic: false, outline: null },
};

/** Resolve the pool-selection seed. `opts.seed` wins; `seed daily` uses the (injectable) date. */
export function seedFor(doc, { seed, date = new Date() } = {}) {
  if (seed != null) return String(seed);
  return doc.seed === 'daily' ? date.toISOString().slice(0, 10) : doc.seed === 'fixed' ? 'fixed' : 'local-session';
}

export function buildTimeline(events, source) {
  const doc = events.doc ?? source;
  const D = doc.duration, warnings = [];
  const warn = (line, message) => warnings.push({ line, message });
  const stops = events.filter(e => e.op === 'stop'), fades = events.filter(e => e.op === 'fade');
  const stopAt = stops.length ? Math.min(...stops.map(e => e.start)) : null;
  const limit = Math.min(D, stopAt ?? Infinity);

  // Candidate clips, grouped by track in start order (events are already sorted by start, then script order).
  const byTrack = new Map();
  for (const e of events) {
    if (e.op === 'fade' || e.op === 'stop') continue;
    if (e.start >= limit - EPS) {
      if (stopAt != null && e.start >= stopAt) warn(e.line, `ignored: starts at or after 'stop' (${stopAt}s)`);
      continue;
    }
    const c = {
      e, track: e.track, start: e.start,
      end: Math.min(limit, e.span != null ? e.start + e.span : Infinity),
      in: null, out: null, drop: false,
    };
    if (!byTrack.has(c.track)) byTrack.set(c.track, []);
    byTrack.get(c.track).push(c);
  }

  // Lifetimes, per track, last clip first so a clip can see its successor's final end.
  for (const arr of byTrack.values()) {
    let next = null; // nearest following clip that survives
    for (let i = arr.length - 1; i >= 0; i--) {
      const c = arr[i];
      if (next && next.start < c.end) {
        if (next.start <= c.start + EPS) c.end = c.start; // replaced at the very instant it starts
        else {
          const wanted = next.e.crossfade ?? 0;
          const cf = Math.min(wanted, next.end - next.start);
          if (wanted > cf + EPS) warn(next.e.line, `crossfade ${wanted}s is longer than the clip itself; clamped to ${cf}s`);
          c.end = Math.min(c.end, next.start + cf);
          if (cf > 0) {
            const overlap = c.end - next.start;
            if (overlap < cf - EPS) warn(next.e.line, `crossfade ${cf}s is longer than the outgoing clip's remaining ${overlap}s`);
            c.out = { type: 'crossfade', duration: overlap };
            next.in = { type: 'crossfade', duration: cf };
          }
        }
      }
      if (c.end - c.start <= EPS) {
        c.drop = true;
        warn(c.e.line, 'clip has zero length and was dropped');
        continue;
      }
      next = c;
    }
    // Explicit fades (crossfade transitions assigned above take precedence on that edge).
    for (const c of arr) {
      if (c.drop) continue;
      if (!c.in) {
        if (c.e.crossfade) c.in = { type: 'fade', duration: Math.min(c.e.crossfade, c.end - c.start) }; // nothing to cross with
        else if (c.e.fadeIn) c.in = { type: 'fade', duration: c.e.fadeIn };
      }
      if (!c.out && c.e.fadeOut) c.out = { type: 'fade', duration: c.e.fadeOut };
    }
  }
  const kept = [...byTrack.values()].flat().filter(c => !c.drop).sort((a, b) => a.start - b.start || a.e.order - b.e.order);

  // Fade automation binds to the newest clip alive on its track when the fade starts.
  const automation = new Map(kept.map(c => [c, []]));
  for (const f of fades) {
    if (f.start >= limit - EPS) continue;
    const alive = kept.filter(c => c.track === f.track && c.start <= f.start + EPS && f.start < c.end - EPS);
    const target = alive.at(-1);
    if (!target) { warn(f.line, `fade targets track '${f.track}' but no clip is active there at ${+f.start.toFixed(3)}s; ignored`); continue; }
    automation.get(target).push({
      property: target.e.kind === 'audio' ? 'volume' : 'opacity',
      to: f.to, start: f.start, end: f.start + f.duration, line: f.line,
    });
  }

  // Track layering: declared `layer`, else order of first appearance in the script. Higher = on top.
  const firstLine = new Map();
  for (const c of kept) firstLine.set(c.track, Math.min(firstLine.get(c.track) ?? Infinity, c.e.line));
  const names = [...firstLine.keys()].sort((a, b) => firstLine.get(a) - firstLine.get(b));
  const tracks = names.map((id, i) => ({ id, layer: doc.tracks?.[id]?.layer ?? i, order: i }))
    .sort((a, b) => a.layer - b.layer || a.order - b.order)
    .map(({ id, layer }) => {
      const types = new Set(kept.filter(c => c.track === id).map(c => c.e.kind));
      return { id, layer, kind: types.size === 1 && types.has('audio') ? 'audio' : types.has('audio') ? 'mixed' : 'visual' };
    });

  const clips = kept.map(c => {
    const { e } = c, type = e.kind;
    const props = { ...DEFAULTS[type] };
    for (const k of Object.keys(props)) if (e[k] !== undefined) props[k] = e[k];
    for (const key of ['scroll', 'scale', 'rotation']) if (e[key] != null) props[key] = e[key];
    const clip = {
      id: e.id, line: e.line, track: c.track, type,
      source: type === 'text' ? null : e.source,
      text: type === 'text' ? e.value : null,
      start: c.start, end: c.end,
      props,
      transitions: { in: c.in, out: c.out },
      automation: automation.get(c).sort((a, b) => a.start - b.start),
    };
    if (e.name) clip.name = e.name;
    if (e.class) { clip.class = e.class; clip.set = Object.keys(DEFAULTS[type]).filter(k => e[k] !== undefined); } // `set`: the properties the script gave explicitly; the rest are left to the stylesheet
    if (e.animations) clip.animations = e.animations;
    if (e.bind) clip.bind = e.bind;
    if (e.file) clip.file = e.file;
    if (e.components) clip.components = e.components;
    return clip;
  });

  return {
    format: TIMELINE_FORMAT, version: TIMELINE_VERSION,
    composition: { title: doc.title, width: doc.width, height: doc.height, fps: doc.fps, duration: D, bpm: doc.bpm, key: doc.key, stopAt, ...(doc.css?.length ? { css: doc.css.map(({ path, line }) => ({ path, line })) } : {}) },
    variables: doc.variables ?? {}, tracks, clips, warnings,
    ...(events.components?.length ? { components: events.components.filter(c => c.start < limit).map(c => ({ ...c,
      end: Math.max(c.start, ...clips.filter(k => k.components?.includes(c.id)).map(k => k.end)),
    })) } : {}),
  };
}

/** Compile `.qew` source (or a parsed AST) straight to a normalized timeline. */
export function compileTimeline(sourceOrDoc, opts = {}) {
  const doc = typeof sourceOrDoc === 'string' ? parse(sourceOrDoc) : sourceOrDoc;
  const events = compile(doc, { seed: seedFor(doc, opts), horizon: opts.horizon ?? doc.duration, params: opts.params });
  return buildTimeline(events, doc);
}
