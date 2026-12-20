// Qew Core, stage 1: AST -> flat, time-resolved event list (repeats expanded, references resolved,
// pool choices made). Stage 2 (timeline.js) turns events into the normalized timeline.
import { animationSeconds } from './animation.js';
import { seconds, fail } from './time.js';
import { DEFAULT_TRACK } from './parser.js';
import { link } from './link.js';

export function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
export function pick(items, seed, identity) {
  if (!items?.length) throw new Error('Empty or missing pool');
  return items[hash(`${seed}:${identity}`) % items.length];
}

/** Media type of a clip event: video | audio | image | text (the op name). */
export const kindOf = e => e.op;

export function compile(source, { seed = 'demo', horizon = source.duration, params } = {}) {
  const doc = source.linked ? source : link(source, { params });
  const sec = t => seconds(t, doc.bpm), result = [];
  let order = 0;
  const components = [];

  // 1. Static index: parent links, enclosing repeats, named events. Then validate.
  const info = new Map(), named = new Map();
  let uid = 0;
  (function index(nodes, parent, repeats) {
    for (const n of nodes) {
      info.set(n, { parent, repeats, uid: uid++ });
      if (n.name) named.set(n.name, n);
      if (n.children) index(n.children, n, n.type === 'every' ? [...repeats, n] : repeats);
    }
  })(doc.nodes, null, []);
  for (const n of info.keys()) {
    if (n.choose && !doc.pools[n.source]?.length) fail(n.line, `unknown or empty pool '${n.source}'`, n.file);
    if (n.crossfade !== undefined && n.fadeIn !== undefined) fail(n.line, "'crossfade' and 'fade in' cannot both be set on one clip", n.file);
    if (!n.ref) continue;
    const d = named.get(n.ref.name);
    if (!d) fail(n.line, `unknown event '${n.ref.shown ?? n.ref.name}'`, n.file);
    const mine = info.get(n).repeats;
    for (const r of info.get(d).repeats) {
      if (!mine.includes(r)) fail(n.line, `'${d.name}' is inside the repeat on line ${r.line}; only events in that repeat can refer to it`, n.file);
    }
    if (n.ref.edge === 'end' && d.op !== 'fade' && d.span == null) {
      fail(n.line, `'${d.name}' (line ${d.line}) has no duration; add 'duration TIME' to refer to its end`, n.file);
    }
  }

  // 2. Lazy resolution. An event's start depends on its parents and on any event it refers to, so we
  // compute starts on demand, memoized per (node, repeat iteration), and detect cycles as we go.
  const memo = new Map(), active = [];
  const label = n => n.name ? `'${n.name}'` : `line ${n.line}`;
  function once(n, iters, compute) {
    const { uid, repeats } = info.get(n);
    const key = `${uid}|${repeats.map(r => `${info.get(r).uid}=${iters.get(r)}`).join(',')}`;
    if (memo.has(key)) return memo.get(key);
    const at = active.findIndex(a => a.key === key);
    if (at >= 0) fail(n.line, `circular timing: ${[...active.slice(at).map(a => label(a.node)), label(n)].join(' → ')}`, n.file);
    active.push({ key, node: n });
    let v;
    try { v = compute(); } finally { active.pop(); }
    memo.set(key, v);
    return v;
  }
  function origin(n, iters) {
    const p = info.get(n).parent;
    return p ? start(p, iters) + (p.type === 'every' ? iters.get(p) * sec(p.time) : 0) : 0;
  }
  function start(n, iters) {
    return once(n, iters, () => {
      let t;
      if (n.ref) {
        const d = named.get(n.ref.name), dIters = new Map(info.get(d).repeats.map(r => [r, iters.get(r)]));
        const base = start(d, dIters) + (n.ref.edge === 'end' ? sec(d.op === 'fade' ? d.duration : d.span) : 0);
        t = base + n.ref.sign * (n.ref.offset ? sec(n.ref.offset) : 0);
      } else t = origin(n, iters) + (n.type === 'at' ? sec(n.time) : 0);
      if (t < -1e-9) fail(n.line, `starts before 0 (${t.toFixed(3)}s)`, n.file);
      return Math.max(0, t);
    });
  }

  // 3. Expand repeats and emit events.
  function visit(nodes, path, iters, ancestry = []) {
    for (const [j, n] of nodes.entries()) {
      const id = `${path}/${j}`;
      if (n.type === 'at') {
        let parents = ancestry;
        if (n.component) {
          components.push({ ...n.component, id, parent: ancestry.at(-1) ?? null, start: start(n, iters) });
          parents = [...ancestry, id];
        }
        visit(n.children, id, iters, parents); continue;
      }
      if (n.type === 'every') {
        const period = sec(n.time);
        if (period <= 0) fail(n.line, 'repeat period must be positive', n.file);
        const t0 = start(n, iters);
        for (let k = 0; t0 + k * period < horizon && k < 10000; k++) visit(n.children, `${id}:${k}`, new Map(iters).set(n, k), ancestry);
        continue;
      }
      const t = start(n, iters);
      const item = { ...n, start: t, order: order++, id };
      if (ancestry.length) item.components = ancestry;
      if (n.op === 'fade') item.duration = sec(n.duration);
      else {
        if (n.choose) item.source = pick(doc.pools[n.source], seed, id);
        if (n.op === 'text' && n.choose) { item.value = item.source; item.source = null; }
        for (const k of ['span', 'fadeIn', 'fadeOut', 'crossfade', 'from']) if (n[k] != null) item[k] = sec(n[k]);
        if (n.animations) item.animations = n.animations.map(animation => {
          const keyframes = animation.keyframes.map(frame => ({ ...frame, time: animationSeconds(frame.time, doc.bpm) }));
          for (let i = 0; i < keyframes.length; i++) {
            if (!Number.isFinite(keyframes[i].time)) fail(keyframes[i].line, 'keyframe time must be finite', n.file);
            if (i && keyframes[i].time <= keyframes[i - 1].time) fail(keyframes[i].line, 'keyframe times must be strictly increasing', n.file);
          }
          return { ...animation, keyframes };
        });
        item.kind = kindOf(item);
        item.track ??= DEFAULT_TRACK[item.kind];
      }
      if (t < horizon) result.push(item);
    }
  }
  visit(doc.nodes, 'root', new Map());
  Object.defineProperty(result, 'components', { value: components });
  Object.defineProperty(result, 'doc', { value: doc }); // lets the v0.1 stateAt(events, t) adapter find the duration
  return result.sort((a, b) => a.start - b.start || a.order - b.order);
}
