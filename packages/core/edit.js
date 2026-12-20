// Qew Core: the edit engine. The `.qew` text is the source of truth; every visual edit (drag a clip, change a property,
// add a track...) is a small, formatting-preserving change to that text. Pure functions: text in, text out. No DOM, no I/O.
//
//   const r = setOption(text, clipLine, 'volume', 0.5);   // -> { text, line? }
//
// Every operation re-parses and re-compiles the result and throws EditError if the edit would break a script that was
// valid before, so a UI can never leave the text in an unparseable state. Lines are 1-based like error messages are.
import { lexSpans, parse, initialValueSpan } from './parser.js';
import { compileTimeline } from './timeline.js';
import { ANIMATABLE, parseKeyframe, animationSeconds, decimalLiteral } from './animation.js';
import { seconds, isTime } from './time.js';

export class EditError extends Error { constructor(m) { super(m); this.name = 'EditError'; } }
const bad = m => { throw new EditError(m); };

const TOP = new Set(['show', 'bpm', 'key', 'seed', 'duration', 'size', 'fps', 'css']);
const CLIPS = new Set(['video', 'audio', 'image', 'text']);
const BLOCKS = new Set(['every', 'at', 'after', 'with']);
const POSITIONS = new Set(['center', 'top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right']);
const NUM = /^-?(?:\d+\.?\d*|\.\d+)$/;
const ARITY = { on: 2, as: 1, duration: 1, volume: 1, opacity: 1, scale: 1, rotation: 1, size: 1, crossfade: 1, color: 1, fit: 1, width: 1, height: 1, from: 1, rate: 1, pan: 1, curve: 1, font: 1, weight: 1, scroll: 1, class: 1, loop: 0, italic: 0 };
const REF = /^([A-Za-z_]\w*)(?:\.(start|end))?(?:\s*([+-])\s*(\d+(?:\.\d+)?(?:ms|s|m|h|bars?)))?$/;
const quote = s => JSON.stringify(String(s));
const simple = s => /^[A-Za-z_][\w-]*$/.test(s);
const r3 = n => Math.round(n * 1000) / 1000;
const num = n => String(+Number(n).toFixed(4));

// --- outline: the structure of a script, with positions ----------------------------------------------------------------
/**
 * Parse a script's line structure (not its meaning). Returns { raw, eol, nodes, root, at(line) } where each node is
 * { kind, line (1-based), indent, toks, parent, children, first, last (0-based line indexes, inclusive) } and kind is one of
 * setting | track | pool | poolitem | block | clip | prop | fade | stop | unknown.
 */
export function outline(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n', raw = text.split(eol);
  const root = { kind: 'root', indent: -1, children: [], parent: null, first: 0, last: -1, toks: [] };
  const stack = [root], nodes = [], byLine = new Map();
  raw.forEach((r, i) => {
    if (!r.trim() || r.trimStart().startsWith('#')) return;
    const toks = lexSpans(r); if (!toks.length) return;
    const indent = r.match(/^ */)[0].length, op = toks[0].text;
    while (stack.length > 1 && indent <= stack.at(-1).indent) stack.pop();
    const parent = stack.at(-1);
    let kind = 'unknown';
    if (parent.kind === 'pool') kind = 'poolitem';
    else if (parent.kind === 'animation') kind = 'keyframe';
    else if (parent.kind === 'clip') kind = op === 'animate' ? 'animation' : 'prop';
    else if (TOP.has(op)) kind = 'setting';
    else if (op === 'track') kind = 'track';
    else if (op === 'pool') kind = 'pool';
    else if (BLOCKS.has(op)) kind = 'block';
    else if (op === 'fade') kind = 'fade';
    else if (op === 'stop') kind = 'stop';
    else if (op === 'display') kind = 'display';
    else if (CLIPS.has(op)) kind = 'clip';
    const node = { kind, line: i + 1, indent, toks, op, parent, children: [], first: i, last: i };
    parent.children.push(node); nodes.push(node); byLine.set(i + 1, node);
    for (let p = parent; p; p = p.parent) p.last = i;
    if (kind === 'pool' || kind === 'block' || kind === 'clip' || kind === 'display' || kind === 'animation') stack.push(node);
  });
  return { raw, eol, root, nodes, at: line => byLine.get(line) ?? null };
}

/** `after X + 2s`, `at 5s`, `every 10s`, `with X`, `at X.end - 1s` -> structured. */
export function blockInfo(node) {
  const [head, ...rest] = node.toks.map(t => t.text);
  if (head === 'every') return { op: 'every', mode: 'every', time: rest[0] };
  if (head === 'at' && /^\d/.test(rest[0] ?? '')) return { op: 'at', mode: 'at', time: rest[0] };
  const m = REF.exec(rest.join(' '));
  if (!m) return { op: head, mode: 'unknown' };
  const [, name, edge, sign, offset] = m;
  return { op: head, mode: head === 'at' ? 'edge' : head, name, edge: head === 'with' ? 'start' : head === 'after' ? 'end' : edge, sign: sign === '-' ? -1 : 1, offset: offset ?? null };
}

// --- helpers -----------------------------------------------------------------------------------------------------------
const finish = (before, o, raw, extra = {}) => {
  const text = raw.join(o.eol);
  let ok = true; try { compileTimeline(before); } catch { ok = false; }
  if (ok) { try { compileTimeline(text); } catch (e) { bad(e.message); } } // never turn a valid script into a broken one
  return { text, ...extra };
};
const clipNode = (o, line) => { const n = o.at(line); if (!n || (n.kind !== 'clip' && n.kind !== 'fade' && n.kind !== 'display')) bad(`line ${line} is not a clip`); return n; };
const lineSlice = (raw, a, b) => raw.slice(a, b + 1);
const reindent = (lines, d) => lines.map(l => l.trim() ? (d >= 0 ? ' '.repeat(d) + l : l.slice(Math.min(-d, l.match(/^ */)[0].length))) : l);
const unitOf = tok => /bars?$/.test(tok ?? '') ? 'bars' : 's';

/** Seconds -> a Qew time token, in bars when `unit` is 'bars' (needs bpm), else seconds with millisecond precision. */
export function fmtTime(sec, { unit = 's', bpm = 85 } = {}) {
  if (unit === 'bars') { const b = Math.round(sec * bpm / 240 * 10000) / 10000; return `${b} ${b === 1 ? 'bar' : 'bars'}`; }
  return `${+r3(sec).toFixed(3)}s`;
}
const tsec = (tok, bpm) => seconds(tok, bpm);

// --- options ----------------------------------------------------------------------------------------------------------
/** Option spans on a line: [{ key, i, n }] where tokens i..i+n-1 are the option and its value. */
function scanOptions(toks, from) {
  const out = [];
  for (let i = from; i < toks.length;) {
    const k = toks[i].text; let n = 1;
    if (k === 'position') n = POSITIONS.has(toks[i + 1]?.text) ? 2 : 3;
    else if (k === 'fade') { n = 1; while (['in', 'out'].includes(toks[i + n]?.text)) n += 2; }
    else if (k === 'outline') n = 2 + (NUM.test(toks[i + 2]?.text ?? '') ? 1 : 0);
    else if (k in ARITY) n = 1 + ARITY[k];
    out.push({ key: k, i, n: Math.min(n, toks.length - i) }); i += n;
  }
  return out;
}
const startOfOptions = node => node.kind === 'fade' ? 99 : (node.toks[1]?.text === 'choose' ? 3 : 2);

/** All option occurrences of a clip: [{ key, node, i, n }] across its command line and property lines. */
function clipOptions(clip) {
  const out = [];
  for (const n of [clip, ...clip.children.filter(n => n.kind === 'prop')]) for (const o of scanOptions(n.toks, n === clip ? startOfOptions(clip) : 0)) out.push({ ...o, node: n });
  return out;
}
const phrase = (key, v) => {
  switch (key) {
    case 'on': return `on track ${simple(v) ? v : quote(v)}`;
    case 'as': return `as ${v}`;
    case 'loop': case 'italic': return key;
    case 'color': return `color ${quote(v)}`;
    case 'font': return `font ${quote(v)}`;
    case 'weight': return `weight ${v === 700 ? 'bold' : v === 400 ? 'normal' : v}`;
    case 'position': return `position ${typeof v === 'string' ? v : `${num(v.x)}% ${num(v.y)}%`}`;
    case 'outline': return `outline ${quote(v.color)}${v.width != null && v.width !== 2 ? ` ${num(v.width)}` : ''}`;
    case 'width': case 'height': return `${key} ${typeof v === 'string' ? v : num(v)}`;
    case 'duration': case 'from': case 'crossfade': return `${key} ${v}`;
    case 'fade': return `fade${v.in ? ` in ${v.in}` : ''}${v.out ? ` out ${v.out}` : ''}`;
    default: return `${key} ${typeof v === 'number' ? num(v) : v}`;
  }
};
const removed = v => v == null || v === false;

/**
 * Set (or with null/false, remove) an option of a clip. Keys: on, as, duration, volume, opacity, loop, crossfade, position,
 * size, width, height, color, fit, from, rate, pan, curve, font, weight, italic, outline, fadeIn, fadeOut.
 * Values: numbers, words, time strings ("1.5s"), `{x,y}` positions in %, `{color,width}` outlines, `true` for flags.
 */
export function setOption(text, line, key, value) {
  const o = outline(text), clip = clipNode(o, line), raw = [...o.raw];
  if (clip.kind === 'fade') bad('fade events have no options; edit them with updateFade');
  const all = clipOptions(clip);
  let found = all.find(x => x.key === (key === 'fadeIn' || key === 'fadeOut' ? 'fade' : key));
  if (key === 'fadeIn' || key === 'fadeOut') {
    const cur = { in: null, out: null };
    if (found) { const t = found.node.toks; for (let j = found.i + 1; j + 1 < found.i + found.n; j += 2) cur[t[j].text] = t[j + 1].text; }
    cur[key === 'fadeIn' ? 'in' : 'out'] = removed(value) ? null : value;
    return write(cur.in || cur.out ? phrase('fade', cur) : null, found);
  }
  return write(removed(value) ? null : phrase(key, value), found);

  function write(ph, f) {
    if (f) {
      const { node, i, n } = f, t = node.toks, ln = node.first;
      const a = t[i].start, b = t[i + n - 1].end;
      if (ph) raw[ln] = raw[ln].slice(0, a) + ph + raw[ln].slice(b);
      else if (node !== clip && node.toks.length === n) raw.splice(ln, 1);          // a property line that held only this option
      else raw[ln] = raw[ln].slice(0, a).replace(/\s+$/, '') + (t[i + n] ? ' ' + raw[ln].slice(t[i + n].start) : raw[ln].slice(b));
    } else if (ph) {
      if (clip.children.length) { // the clip uses property lines: add one beside the others
        const ind = ' '.repeat(clip.children[0].indent);
        raw.splice(clip.last + 1, 0, ind + ph);
      } else { const end = clip.toks.at(-1).end; raw[clip.first] = raw[clip.first].slice(0, end) + ' ' + ph + raw[clip.first].slice(end); }
    }
    return finish(text, o, raw);
  }
}

/** Change the text of a `text` clip, or the file of a media clip. */
export function setClipContent(text, line, value) {
  const o = outline(text), clip = clipNode(o, line), raw = [...o.raw], t = clip.toks[1];
  if (!t || t.text === 'choose') bad('this clip picks from a pool; change the pool instead');
  raw[clip.first] = raw[clip.first].slice(0, t.start) + quote(value) + raw[clip.first].slice(t.end);
  return finish(text, o, raw);
}
/** Make a clip pick from a pool (`choose NAME`), or give it a fixed value again. */
export function setClipPool(text, line, pool, fixedValue = '') {
  const o = outline(text), clip = clipNode(o, line), raw = [...o.raw], toks = clip.toks;
  const span = toks[1]?.text === 'choose' ? [toks[1].start, toks[2].end] : [toks[1].start, toks[1].end];
  raw[clip.first] = raw[clip.first].slice(0, span[0]) + (pool ? `choose ${pool}` : quote(fixedValue)) + raw[clip.first].slice(span[1]);
  return finish(text, o, raw);
}

// --- fade events (automation) -----------------------------------------------------------------------------------------
/** Change fields of a `fade TRACK to V over T [as NAME]` event. */
export function updateFade(text, line, { track, to, over, name } = {}) {
  const o = outline(text), f = o.at(line); if (f?.kind !== 'fade') bad(`line ${line} is not a fade`);
  const raw = [...o.raw], t = f.toks.map(x => ({ ...x }));
  const set = (i, v) => { raw[f.first] = raw[f.first].slice(0, t[i].start) + v + raw[f.first].slice(t[i].end); const d = v.length - (t[i].end - t[i].start); for (let j = i; j < t.length; j++) { if (j > i) t[j].start += d; t[j].end += d; } };
  if (track != null) set(1, simple(track) ? track : quote(track));
  if (to != null) set(3, num(to));
  if (over != null) set(5, over);
  if (name !== undefined) {
    const k = t.findIndex((x, i) => i >= 5 && x.text === 'as');
    if (name && k >= 0) set(k + 1, name); else if (name) raw[f.first] += ` as ${name}`;
    else if (k >= 0) raw[f.first] = raw[f.first].slice(0, t[k].start).replace(/\s+$/, '') + raw[f.first].slice(t[k + 1].end);
  }
  return finish(text, o, raw);
}

// --- timing ------------------------------------------------------------------------------------------------------------
/** Header text for a block: { mode: 'at', time } | { mode: 'after'|'with', name, sign?, offset? } | { mode: 'edge', name, edge, sign?, offset? } | { mode: 'every', time }. */
export function blockHeader(s) {
  const off = s.offset ? ` ${s.sign < 0 ? '-' : '+'} ${s.offset}` : '';
  switch (s.mode) {
    case 'at': return `at ${s.time}`;
    case 'every': return `every ${s.time}`;
    case 'after': return `after ${s.name}${off}`;
    case 'with': return `with ${s.name}${off}`;
    case 'edge': return `at ${s.name}.${s.edge}${off}`;
    default: bad(`unknown timing mode '${s.mode}'`);
  }
}
/** Replace a block's timing. */
export function setBlockTiming(text, line, spec) {
  const o = outline(text), b = o.at(line); if (b?.kind !== 'block') bad(`line ${line} is not a block`);
  const raw = [...o.raw];
  raw[b.first] = raw[b.first].slice(0, b.toks[0].start) + blockHeader(spec) + raw[b.first].slice(b.toks.at(-1).end);
  return finish(text, o, raw);
}

/** The header that puts a block `d` seconds later (or earlier). */
function shifted(info, d, bpm) {
  if (info.mode === 'at') return { mode: 'at', time: fmtTime(Math.max(0, tsec(info.time, bpm) + d), { unit: unitOf(info.time), bpm }) };
  if (info.mode === 'every') bad('an `every` block repeats; move the clips inside it instead');
  const cur = info.sign * (info.offset ? tsec(info.offset, bpm) : 0), next = r3(cur + d);
  const unit = info.offset ? unitOf(info.offset) : 's';
  return { ...info, mode: info.mode, sign: next < 0 ? -1 : 1, offset: Math.abs(next) < 0.0005 ? null : fmtTime(Math.abs(next), { unit, bpm }) };
}

/**
 * Move a clip or fade event `d` seconds in time. If it is alone in its `at`/`after`/`with` block the block moves; otherwise the
 * clip is taken out into a new block of its own right after, so its neighbours stay put. Clips at the top level or directly in
 * an `every` are wrapped in a new `at` block.
 */
export function moveNode(text, line, d, { bpm = 85 } = {}) {
  const o = outline(text), n = clipNode(o, line), P = n.parent, raw = [...o.raw];
  d = r3(d);
  if (P.kind === 'block' && P.op !== 'every') {
    const info = blockInfo(P), head = blockHeader(shifted(info, d, bpm));
    if (P.children.length === 1) {
      raw[P.first] = raw[P.first].slice(0, P.toks[0].start) + head + raw[P.first].slice(P.toks.at(-1).end);
      return finish(text, o, raw, { line });
    }
    const body = reindent(lineSlice(raw, n.first, n.last), P.indent + 2 - n.indent);
    raw.splice(n.first, n.last - n.first + 1);
    const after = P.last - (n.last - n.first + 1) + 1;
    raw.splice(after, 0, ' '.repeat(P.indent) + head, ...body);
    return finish(text, o, raw, { line: after + 2 });
  }
  const t = Math.max(0, d);
  const ind = ' '.repeat(n.indent), body = reindent(lineSlice(raw, n.first, n.last), 2);
  raw.splice(n.first, n.last - n.first + 1, `${ind}at ${fmtTime(t, { bpm })}`, ...body);
  return finish(text, o, raw, { line: n.first + 2 });
}

// --- compound edits (use facts from the compiled clip) -----------------------------------------------------------------
const isMedia = c => c.type === 'video' || c.type === 'audio';
/**
 * Trim a clip to [start, end] (seconds). Moving the start edge also shifts a media clip's in-point (`from`) so the picture/sound
 * stays in sync with the timeline. `clip` is the compiled clip ({ type, start, end, line, props:{from, rate} }).
 */
export function trimClip(text, clip, { start = clip.start, end = clip.end }, { bpm = 85 } = {}) {
  start = r3(start); end = r3(end);
  if (end - start < 0.01) bad('a clip needs a duration of at least 10 ms');
  let t = text, line = clip.line;
  const d = r3(start - clip.start);
  if (Math.abs(d) > 0.0004) {
    ({ text: t, line } = moveNode(t, line, d, { bpm }));
    if (isMedia(clip)) {
      const from = Math.max(0, r3((clip.props.from ?? 0) + d * (clip.props.rate ?? 1)));
      t = setOption(t, line, 'from', from > 0 ? fmtTime(from) : null).text;
    }
  }
  if (d && clip.animations) t = retimeAnimations(t, line, clip.animations, d).text;
  t = setOption(t, line, 'duration', fmtTime(end - start)).text;
  return { text: t, line };
}
/** Split a clip at time `at` into two clips (the second begins where the first ends and continues the media). */
export function splitClip(text, clip, at, { bpm = 85 } = {}) {
  at = r3(at);
  if (at <= clip.start + 0.01 || at >= clip.end - 0.01) bad('place the playhead inside the clip to split it');
  const dup = duplicateNode(text, clip.line);
  const moved = moveNode(dup.text, dup.line, at - clip.start, { bpm });
  let t = moved.text, second = moved.line;
  t = setOption(t, second, 'duration', fmtTime(clip.end - at)).text;
  t = setOption(t, second, 'fadeIn', null).text;
  if (isMedia(clip)) t = setOption(t, second, 'from', fmtTime(r3((clip.props.from ?? 0) + (at - clip.start) * (clip.props.rate ?? 1)))).text;
  if (clip.animations) t = retimeAnimations(t, second, clip.animations, at - clip.start).text;
  const first = clip.line; // the copy goes below the original, so the original's line is unchanged
  t = setOption(t, first, 'duration', fmtTime(at - clip.start)).text;
  t = setOption(t, first, 'fadeOut', null).text;
  t = setOption(t, first, 'crossfade', null).text;
  return { text: t, line: second, first };
}

// --- adding and removing ---------------------------------------------------------------------------------------------
const topAbsoluteBlocks = o => o.root.children.filter(n => n.kind === 'block' && n.op === 'at' && /^\d/.test(n.toks[1]?.text ?? ''));

/** Insert lines (an `at T` block, or lines for an existing block) at the right chronological place at the top level. */
function insertAtTime(o, raw, startSec, lines, bpm) {
  const same = topAbsoluteBlocks(o).find(b => Math.abs(tsec(b.toks[1].text, bpm) - startSec) < 0.0005);
  if (same) { // join the block already starting at this time
    const body = reindent(lines.slice(1), same.indent);
    raw.splice(same.last + 1, 0, ...body); return same.last + 2;
  }
  const next = topAbsoluteBlocks(o).find(b => tsec(b.toks[1].text, bpm) > startSec);
  let idx;
  if (next) idx = next.first; // before the first later block (and its leading comments)
  else { let last = raw.length - 1; while (last >= 0 && !raw[last].trim()) last--; idx = last + 1; }
  if (next) { let j = idx; while (j > 0 && raw[j - 1].trimStart().startsWith('#')) j--; idx = j; }
  raw.splice(idx, 0, ...lines); return idx + 2;
}

/**
 * Add a clip at an absolute time. spec: { type, source?, text?, start, track?, duration?, options?: { key: value } }.
 * Returns the new clip's line.
 */
export function addClip(text, spec, { bpm = 85 } = {}) {
  const o = outline(text), raw = [...o.raw];
  const head = [spec.type, spec.type === 'text' ? quote(spec.text ?? 'New text') : quote(spec.source ?? 'media/file')];
  const opts = { ...(spec.track ? { on: spec.track } : {}), ...(spec.duration != null ? { duration: typeof spec.duration === 'number' ? fmtTime(spec.duration, { bpm }) : spec.duration } : {}), ...(spec.options ?? {}) };
  for (const [k, v] of Object.entries(opts)) if (!removed(v)) head.push(phrase(k, v));
  const line = insertAtTime(o, raw, r3(spec.start ?? 0), [`at ${fmtTime(r3(spec.start ?? 0), { bpm })}`, `  ${head.join(' ')}`], bpm);
  return finish(text, o, raw, { line });
}
/** Add a fade-automation event `fade TRACK to V over T` at an absolute time. */
export function addFade(text, { start, track, to = 0, over = '1s', name }, { bpm = 85 } = {}) {
  const o = outline(text), raw = [...o.raw];
  const line = insertAtTime(o, raw, r3(start ?? 0), [`at ${fmtTime(r3(start ?? 0), { bpm })}`, `  fade ${simple(track) ? track : quote(track)} to ${num(to)} over ${over}${name ? ` as ${name}` : ''}`], bpm);
  return finish(text, o, raw, { line });
}

/** Delete a node (clip, fade, block, pool...) with everything inside it; empty parent blocks go too. */
export function deleteNode(text, line) {
  const o = outline(text), n = o.at(line); if (!n) bad(`nothing to delete at line ${line}`);
  const raw = [...o.raw];
  let victim = n;
  while (victim.parent && victim.parent.kind === 'block' && victim.parent.children.length === 1) victim = victim.parent;
  raw.splice(victim.first, victim.last - victim.first + 1);
  return finish(text, o, raw);
}
/** Copy a node right after itself, inside the same block. Returns the copy's line. */
export function duplicateNode(text, line) {
  const o = outline(text), n = o.at(line); if (!n) bad(`nothing to duplicate at line ${line}`);
  const raw = [...o.raw], body = lineSlice(raw, n.first, n.last).map(l => l.replace(/\bas\s+[A-Za-z_]\w*/, '').replace(/\s+$/, '')); // names must stay unique
  raw.splice(n.last + 1, 0, ...body);
  return finish(text, o, raw, { line: n.last + 2 });
}

// --- tracks ------------------------------------------------------------------------------------------------------------
/** Where new setting-like lines (track declarations, pools) go: after the last existing one, else before the first block/clip. */
function declarationSpot(o, kinds) {
  const last = [...o.root.children].reverse().find(n => kinds.includes(n.kind));
  if (last) return last.last + 1;
  const first = o.root.children.find(n => !['setting', 'track', 'pool'].includes(n.kind));
  if (first) { let j = first.first; while (j > 0 && (o.raw[j - 1].trimStart().startsWith('#'))) j--; return j; }
  return o.raw.length;
}
/** Set a track's layer (stacking order, higher = on top); null removes the declaration. */
export function setTrackLayer(text, name, layer) {
  const o = outline(text), raw = [...o.raw];
  const decl = o.root.children.find(n => n.kind === 'track' && (n.toks[1]?.text.replace(/^"|"$/g, '') === name));
  if (decl) {
    if (layer == null) raw.splice(decl.first, 1);
    else raw[decl.first] = raw[decl.first].slice(0, decl.toks[3].start) + num(layer) + raw[decl.first].slice(decl.toks[3].end);
  } else if (layer != null) raw.splice(declarationSpot(o, ['track']), 0, `track ${simple(name) ? name : quote(name)} layer ${num(layer)}`);
  return finish(text, o, raw);
}
/** Rename a track everywhere it is used. */
export function renameTrack(text, from, to) {
  if (!to || /\s/.test(to) && !simple(to)) bad('track names should be a single word');
  const o = outline(text), raw = [...o.raw], edits = [];
  const same = t => t && t.text.replace(/^"|"$/g, '') === from;
  for (const n of o.nodes) {
    if (n.kind === 'track' && same(n.toks[1])) edits.push([n.first, n.toks[1]]);
    else if (n.kind === 'fade' && same(n.toks[1])) edits.push([n.first, n.toks[1]]);
    else if (n.kind === 'clip' || n.kind === 'prop') for (const s of scanOptions(n.toks, n.kind === 'clip' ? startOfOptions(n) : 0)) if (s.key === 'on' && same(n.toks[s.i + 2])) edits.push([n.first, n.toks[s.i + 2]]);
  }
  for (const [ln, t] of edits.sort((a, b) => b[0] - a[0] || b[1].start - a[1].start)) raw[ln] = raw[ln].slice(0, t.start) + (simple(to) ? to : quote(to)) + raw[ln].slice(t.end);
  return finish(text, o, raw);
}

// --- pools -------------------------------------------------------------------------------------------------------------
/** Create or replace a pool's items. */
export function setPool(text, name, items) {
  if (!/^[\w-]+$/.test(name)) bad('pool names are letters, digits, _ and -');
  const o = outline(text), raw = [...o.raw], pool = o.root.children.find(n => n.kind === 'pool' && n.toks[1]?.text === name);
  const lines = items.map(s => `  ${quote(s)}`);
  if (pool) raw.splice(pool.first + 1, pool.last - pool.first, ...lines);
  else raw.splice(declarationSpot(o, ['pool', 'track']), 0, `pool ${name}`, ...lines);
  return finish(text, o, raw);
}
export function deletePool(text, name) {
  const o = outline(text), pool = o.root.children.find(n => n.kind === 'pool' && n.toks[1]?.text === name); if (!pool) bad(`no pool '${name}'`);
  const raw = [...o.raw]; raw.splice(pool.first, pool.last - pool.first + 1); return finish(text, o, raw);
}
export function renamePool(text, from, to) {
  if (!/^[\w-]+$/.test(to)) bad('pool names are letters, digits, _ and -');
  const o = outline(text), raw = [...o.raw], edits = [];
  for (const n of o.nodes) {
    if (n.kind === 'pool' && n.toks[1]?.text === from) edits.push([n.first, n.toks[1]]);
    else if (n.kind === 'clip' && n.toks[1]?.text === 'choose' && n.toks[2]?.text === from) edits.push([n.first, n.toks[2]]);
  }
  for (const [ln, t] of edits) raw[ln] = raw[ln].slice(0, t.start) + to + raw[ln].slice(t.end);
  return finish(text, o, raw);
}

// --- composition settings ---------------------------------------------------------------------------------------------
/** Set show / size / fps / duration / bpm / key / seed. Value is the text after the keyword (`1920x1080`, `30s`, ...). */
export function setSetting(text, key, value) {
  if (!TOP.has(key)) bad(`unknown setting '${key}'`);
  const o = outline(text), raw = [...o.raw], n = o.root.children.find(x => x.kind === 'setting' && x.op === key);
  const v = key === 'show' || key === 'key' ? quote(value) : String(value);
  if (n) raw[n.first] = raw[n.first].slice(0, n.toks[1].start) + v + raw[n.first].slice(n.toks.at(-1).end);
  else {
    const last = [...o.root.children].reverse().find(x => x.kind === 'setting');
    raw.splice(last ? last.last + 1 : 0, 0, `${key} ${v}`);
  }
  return finish(text, o, raw);
}

// --- queries for the UI ------------------------------------------------------------------------------------------------
/** Names that can be referenced by `after`/`with`/`at NAME.edge`: [{ name, line, kind, hasDuration }]. */
export function eventNames(text) {
  const o = outline(text), out = [];
  for (const n of o.nodes) {
    if (n.kind === 'clip') {
      const opts = clipOptions(n), as = opts.find(x => x.key === 'as');
      if (as) out.push({ name: as.node.toks[as.i + 1]?.text, line: n.line, kind: 'clip', hasDuration: opts.some(x => x.key === 'duration') });
    } else if (n.kind === 'fade') { const k = n.toks.findIndex((t, i) => i >= 5 && t.text === 'as'); if (k >= 0) out.push({ name: n.toks[k + 1]?.text, line: n.line, kind: 'fade', hasDuration: true }); }
  }
  return out;
}
/** The chain of blocks around a node, outermost first: [{ line, op, mode, ...blockInfo }]. */
export function timingPath(text, line) {
  const o = outline(text), n = o.at(line), path = [];
  for (let p = n?.parent; p && p.kind === 'block'; p = p.parent) path.unshift({ line: p.line, ...blockInfo(p) });
  return path;
}
/** Options currently written for a clip: { key: raw token text(s) }, for showing what is set explicitly. */
export function explicitOptions(text, line) {
  const o = outline(text), clip = clipNode(o, line), out = {};
  for (const x of clipOptions(clip)) out[x.key] = x.node.toks.slice(x.i + 1, x.i + x.n).map(t => t.text).join(' ') || true;
  return out;
}
export { isTime, parse };

/** Set one display-instance parameter without changing its included source file. */
export function setDisplayParam(text, line, name, value) {
  const o = outline(text), node = o.at(line), raw = [...o.raw];
  if (node?.kind !== 'display') bad(`line ${line} is not a component instance`);
  const param = node.children.find(n => n.toks[0]?.text === 'param' && n.toks[1]?.text === name);
  if (param) {
    if (value == null) raw.splice(param.first, 1);
    else raw[param.first] = raw[param.first].slice(0, param.toks[2].start) + value + raw[param.first].slice(param.toks[2].end);
  } else if (value != null) raw.splice(node.last + 1, 0, ' '.repeat(node.indent + 2) + `param ${name} ${value}`);
  return finish(text, o, raw, { line });
}

/** Add a reusable component, reusing an existing include and giving every display a unique instance name. */
export function addDisplay(text, { path, module = 'component', start = 0, params = {} }, { bpm = 85 } = {}) {
  const doc = parse(text), o = outline(text), raw = [...o.raw];
  if (!/^[A-Za-z_]\w*$/.test(module) || !Number.isFinite(start) || start < 0) bad('a component needs a valid module name and non-negative start');
  const names = new Set([...doc.includes.map(i => i.alias), ...doc.decls.map(d => d.name), ...Object.keys(doc.sequences), ...Object.keys(doc.names)]);
  const displays = new Set();
  const walk = nodes => { for (const n of nodes) { if (n.op === 'display') displays.add(n.instance ?? n.module); if (n.children) walk(n.children); } };
  walk(doc.nodes);
  const existing = doc.includes.find(i => i.path === path && i.alias);
  let alias = existing?.alias ?? module, n = 2;
  if (!existing) {
    while (names.has(alias)) alias = `${module}${n++}`;
    const last = doc.includes.at(-1);
    raw.splice(last ? last.line : 0, 0, `include ${quote(path)} as ${alias}`);
  }
  let instance = alias, count = 2;
  while (displays.has(instance) || names.has(instance) && instance !== alias) instance = `${alias}${count++}`;
  const values = Object.entries(params).map(([name, value]) => {
    if (!/^[A-Za-z_]\w*$/.test(name)) bad(`invalid parameter name '${name}'`);
    let token;
    if (value && typeof value === 'object' && '$time' in value && isTime(value.$time)) token = value.$time;
    else if (typeof value === 'string') token = quote(value);
    else if (typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) token = String(value);
    else bad(`parameter '${name}' must be a scalar value or time`);
    return `    param ${name} ${token}`;
  });
  if (raw.at(-1)?.trim()) raw.push('');
  const line = raw.length + 2;
  raw.push(`at ${fmtTime(start, { bpm })}`, `  display ${alias} as ${instance}`, ...values);
  const result = { text: raw.join(o.eol), line, instance };
  parse(result.text); // Includes need the project loader for semantic validation, but syntax is checked here.
  return result;
}

/** Write per-instance JSON initial values in the main source, preserving other lines and comments. */
export function setInitialValues(text, values) {
  const doc = parse(text), o = outline(text), raw = [...o.raw];
  for (const [name, value] of Object.entries(values)) {
    if (!/^[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*$/.test(name)) bad(`invalid runtime variable name '${name}'`);
    const initial = doc.initials.find(item => item.name === name);
    if (initial) {
      const line = raw[initial.line - 1], span = initialValueSpan(line);
      raw[initial.line - 1] = line.slice(0, span.start) + JSON.stringify(value) + line.slice(span.end);
    } else raw.push(`initial ${name} ${JSON.stringify(value)}`);
  }
  const result = { text: raw.join(o.eol) };
  parse(result.text);
  return result;
}

// --- clip-local keyframes -------------------------------------------------------------------------------------------
const frameWords = (property, frame) => [frame.time, ...(property === 'position' ? [`${decimalLiteral(frame.value.x)}%`, `${decimalLiteral(frame.value.y)}%`] : [decimalLiteral(frame.value)]), frame.easing ?? 'linear'];
const animationNode = (o, line, property) => clipNode(o, line).children.find(n => n.kind === 'animation' && n.toks[1]?.text === property);

/** Change only requested tokens, preserving references, comments and the rest of the frame. */
export function setKeyframe(text, line, property, index, changes) {
  const o = outline(text), frame = animationNode(o, line, property)?.children[index];
  if (!frame) bad('keyframe no longer exists');
  const raw = [...o.raw], toks = frame.toks, size = property === 'position' ? 3 : 2, edits = [];
  if (changes.time !== undefined) edits.push([toks[0].start, toks[0].end, changes.time]);
  if (changes.value !== undefined) {
    const values = property === 'position' ? `${decimalLiteral(changes.value.x)}% ${decimalLiteral(changes.value.y)}%` : decimalLiteral(changes.value);
    edits.push([toks[1].start, toks[size - 1].end, values]);
  }
  if (changes.easing !== undefined) edits.push(toks[size] ? [toks[size].start, toks[size].end, changes.easing] : [toks.at(-1).end, toks.at(-1).end, ' ' + changes.easing]);
  let result = raw[frame.first];
  for (const [a, b, value] of edits.sort((a,b) => b[0] - a[0])) result = result.slice(0,a) + value + result.slice(b);
  const words = lexSpans(result).map(t => t.text);
  if (!words.some(w => w.startsWith('$'))) parseKeyframe(property, words, frame.line);
  raw[frame.first] = result;
  return finish(text, o, raw, { line });
}

/** Insert a frame in time order. The editor supplies an index for parameterized time tokens. */
export function addKeyframe(text, line, property, frame, { bpm = 85, index } = {}) {
  if (!ANIMATABLE.includes(property)) bad(`cannot animate ${property}`);
  const words = frameWords(property, frame); parseKeyframe(property, words, line);
  const o = outline(text), clip = clipNode(o, line), a = animationNode(o, line, property), raw = [...o.raw];
  if (a) {
    if (index == null) index = a.children.findIndex(n => animationSeconds(n.toks[0].text, bpm) > animationSeconds(frame.time, bpm));
    if (index < 0) index = a.children.length;
    const at = a.children[index]?.first ?? a.last + 1;
    raw.splice(at, 0, ' '.repeat(a.children[0]?.indent ?? a.indent + 2) + words.join(' '));
  } else raw.splice(clip.last + 1, 0, ' '.repeat(clip.indent + 2) + 'animate ' + property, ' '.repeat(clip.indent + 4) + words.join(' '));
  return finish(text, o, raw, { line });
}
export function removeAnimation(text, line, property) {
  const o = outline(text), a = animationNode(o, line, property), raw = [...o.raw];
  if (a) raw.splice(a.first, a.last - a.first + 1);
  return finish(text, o, raw, { line });
}
export function deleteKeyframe(text, line, property, index) {
  const o = outline(text), a = animationNode(o, line, property), frame = a?.children[index];
  if (!frame) bad('keyframe no longer exists');
  if (a.children.length === 1) return removeAnimation(text, line, property);
  const raw = [...o.raw]; raw.splice(frame.first, 1);
  return finish(text, o, raw, { line });
}
/** Keep the exact interpolation curve when a new clip start cuts through an eased segment. */
function retimeAnimations(text, line, animations, offset) {
  // Apply all times together: individually changing a frame could temporarily break ordering.
  const o = outline(text), raw = [...o.raw];
  for (const animation of animations) {
    const a = animationNode(o, line, animation.property);
    animation.keyframes.forEach((frame, i) => {
      const n = a.children[i], tok = n.toks[0];
      raw[n.first] = raw[n.first].slice(0,tok.start) + `${decimalLiteral(frame.time - offset)}s` + raw[n.first].slice(tok.end);
    });
  }
  return finish(text, o, raw, { line });
}
