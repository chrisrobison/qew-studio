// Qew Core: source text -> abstract syntax tree. Indentation-based, strict, line-numbered errors.
import { ANIMATABLE, parseKeyframe } from './animation.js';
import { seconds, isTime, fail } from './time.js';

// --- Lexer -------------------------------------------------------------------------------------
// Tokens are "quoted strings" or whitespace-separated words. A `#` followed by whitespace (or end of
// line) starts a comment; `#fff` is an ordinary word. `4 bars` / `500 ms` are merged into one token.
const TOKEN = /"(?:\\.|[^"\\])*"|#(?:\s.*)?$|\S+/g;
export function lex(s) {
  const out = [];
  for (const [t] of s.matchAll(TOKEN)) {
    if (/^#(\s|$)/.test(t)) break;
    if (/^(ms|s|m|h|bars?)$/.test(t) && /^-?\d+(?:\.\d+)?$/.test(out.at(-1) || '')) out[out.length - 1] += t;
    else out.push(t);
  }
  return out;
}
/** Like lex(), but each token is { text, start, end } with its position in the line (a merged `4 bars` spans both words). */
export function lexSpans(s) {
  const out = [];
  for (const m of s.matchAll(TOKEN)) {
    const t = m[0], start = m.index, end = start + t.length;
    if (/^#(\s|$)/.test(t)) break;
    const prev = out.at(-1);
    if (/^(ms|s|m|h|bars?)$/.test(t) && prev && /^-?\d+(?:\.\d+)?$/.test(prev.text)) { prev.text += t; prev.end = end; }
    else out.push({ text: t, start, end });
  }
  return out;
}
/** Locate the JSON value on an initial line, ignoring a trailing comment outside JSON strings. */
export function initialValueSpan(raw) {
  const prefix = /^\s*initial\s+\S+\s+/.exec(raw);
  if (!prefix) throw new Error('initial needs a variable name and JSON value');
  const start = prefix[0].length;
  let quoted = false, escaped = false, end = raw.length;
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i];
    if (quoted) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') quoted = false; }
    else if (ch === '"') quoted = true;
    else if (ch === '#' && (i + 1 === raw.length || /\s/.test(raw[i + 1]))) { end = i; break; }
  }
  while (end > start && /\s/.test(raw[end - 1])) end--;
  return { start, end };
}
const isQuoted = t => t?.startsWith('"');
function str(tok, line) {
  if (!isQuoted(tok)) return tok;
  try { const v = JSON.parse(tok); if (typeof v === 'string') return v; } catch { /* fall through */ }
  return fail(line, `invalid or unterminated string ${tok}`);
}
const NAME = /^[A-Za-z_]\w*$/;
const NUM = /^-?(?:\d+\.?\d*|\.\d+)$/;
function num(tok, line, what, lo = -Infinity, hi = Infinity) {
  if (!NUM.test(tok ?? '')) fail(line, `expected a number after '${what}'`);
  const n = Number(tok);
  if (n < lo || n > hi) fail(line, `${what} must be between ${lo} and ${hi}`);
  return n;
}
function time(tok, line, what) {
  if (!isTime(tok)) fail(line, `expected a duration after '${what}'`);
  return tok;
}

// --- References and values (v0.5) ---------------------------------------------------------------
// `$name.path` is a whole-token reference; `${name.path}` interpolates inside a quoted string (`$${` escapes).
// Neither is resolved here: the parser keeps tokens as written and the linker (link.js) substitutes typed values
// into the token stream, so a value can never change the structure of the line it lands in.
export const PATH = '[A-Za-z_][\\w-]*(?:\\.[A-Za-z_][\\w-]*)*';
export const REF_TOKEN = new RegExp(`^\\$(${PATH})$`);
export const INTERP = new RegExp(`(\\$\\$\\{)|\\$\\{\\s*(${PATH})\\s*\\}`, 'g');
export const isRefToken = t => REF_TOKEN.test(t) || (isQuoted(t) && /\$\{/.test(t));
const DECL_NAME = new RegExp(`^${PATH}$`);
const TIME_WORD = /^\d+(?:\.\d+)?(?:ms|s|m|h|bars?)$/;
/** One value token -> AST value: string, number, boolean, `{ $time }`, `{ $ref }`; strings may hold ${} interpolation. */
function valueOf(tok, line) {
  if (isQuoted(tok)) return str(tok, line);
  const r = REF_TOKEN.exec(tok);
  if (r) return { $ref: r[1] };
  if (tok === 'true' || tok === 'false') return tok === 'true';
  if (NUM.test(tok)) return Number(tok);
  if (TIME_WORD.test(tok)) return { $time: tok };
  if (/^#[0-9a-fA-F]{3,8}$/.test(tok)) return tok; // a bare color word
  return fail(line, `expected a value (string, number, true/false, color, time or $reference), got '${tok}'`);
}
/** Split `a, "b, c", 3` on top-level commas. */
function splitArgs(s, line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { cur += ch; if (ch === '\\') cur += s[++i] ?? ''; else if (ch === '"') q = false; }
    else if (ch === '"') { q = true; cur += ch; }
    else if (ch === ',') { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (q) fail(line, 'unterminated string in argument list');
  if (cur.trim() || out.length) out.push(cur.trim());
  if (out.some(a => !a)) fail(line, 'empty argument');
  return out;
}

// --- Clip commands -----------------------------------------------------------------------------
// op -> class.
const CLASS = { video: 'video', audio: 'audio', image: 'image', text: 'text' };
export const DEFAULT_TRACK = { video: 'background', audio: 'music', image: 'overlay', text: 'text' };
const POSITIONS = ['center', 'top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];
// option -> classes it applies to (undefined = all)
export const APPLIES = {
  volume: ['audio', 'video'], loop: ['audio', 'video'],
  fit: ['video', 'image'], width: ['video', 'image'], height: ['video', 'image'],
  size: ['text'], color: ['text'],
  scale: ['video', 'image', 'text'], rotation: ['video', 'image', 'text'],
  position: ['video', 'image', 'text'], opacity: ['video', 'image', 'text'],
  from: ['audio', 'video'], rate: ['audio', 'video'], pan: ['audio'], curve: ['audio', 'video'],
  font: ['text'], weight: ['text'], italic: ['text'], outline: ['text'], scroll: ['text'],
};
const OPTIONS = new Set(['on', 'as', 'duration', 'volume', 'loop', 'fade', 'crossfade', 'position', 'size', 'width', 'height', 'color', 'opacity', 'fit', 'from', 'rate', 'pan', 'curve', 'font', 'weight', 'italic', 'outline', 'scroll', 'class', 'scale', 'rotation']);
const CLASS_LIST = /^-?[A-Za-z_][\w-]*(?:\s+-?[A-Za-z_][\w-]*)*$/;

function parseOptions(node, args, line) {
  const set = (key, v, label = key) => {
    if (node[key] !== undefined) fail(line, `duplicate '${label}'`);
    node[key] = v;
  };
  for (let i = 0; i < args.length;) {
    const w = args[i++];
    if (isQuoted(w) || !OPTIONS.has(w)) fail(line, `unknown option '${str(w, line)}' for '${node.op}'`);
    if (APPLIES[w] && !APPLIES[w].includes(CLASS[node.op])) fail(line, `'${w}' does not apply to ${node.op}`);
    switch (w) {
      case 'on':
        if (args[i++] !== 'track') fail(line, "expected 'on track NAME'");
        if (!args[i]) fail(line, "expected a track name after 'on track'");
        set('track', str(args[i++], line), 'on track');
        break;
      case 'as':
        if (!NAME.test(args[i] || '')) fail(line, "expected a name after 'as'");
        set('name', args[i++], 'as');
        break;
      case 'duration': set('span', time(args[i++], line, w), 'duration'); break;
      case 'volume': set('volume', num(args[i++], line, w, 0, 1)); break;
      case 'scale': case 'rotation': {
        const value = num(args[i++], line, w, w === 'scale' ? 0 : -Infinity);
        if (!Number.isFinite(value)) fail(line, `${w} needs a finite number`);
        set(w, value); break;
      }
      case 'opacity': set('opacity', num(args[i++], line, w, 0, 1)); break;
      case 'size': set('size', num(args[i++], line, w, 1)); break;
      case 'scroll': set('scroll', num(args[i++], line, w, 1)); break; // pixels per second, right to left
      case 'class': {
        const c = str(args[i++] ?? '', line).trim();
        if (!CLASS_LIST.test(c)) fail(line, "expected a CSS class name (or \"two names\") after 'class'");
        set('class', c.split(/\s+/).join(' '));
        break;
      }
      case 'loop': set('loop', true); break;
      case 'italic': set('italic', true); break;
      case 'from': set('from', time(args[i++], line, w)); break;
      case 'rate': set('rate', num(args[i++], line, w, 0.25, 4)); break;
      case 'pan': set('pan', num(args[i++], line, w, -1, 1)); break;
      case 'curve':
        if (!['linear', 'equal-power'].includes(args[i])) fail(line, "expected linear or equal-power after 'curve'");
        set('curve', args[i++]);
        break;
      case 'font': {
        const f = str(args[i++], line);
        if (!f || !/^[\w .,'-]+$/.test(f)) fail(line, "expected a font family name after 'font'");
        set('font', f);
        break;
      }
      case 'weight': {
        const v = args[i++];
        if (v === 'normal' || v === 'bold') set('weight', v === 'bold' ? 700 : 400);
        else if (/^[1-9]00$/.test(v ?? '')) set('weight', +v);
        else fail(line, "expected normal, bold or 100-900 after 'weight'");
        break;
      }
      case 'outline': {
        const c = str(args[i++], line);
        if (!c || !/^[#\w(),.%\s-]+$/.test(c)) fail(line, "expected a color after 'outline'");
        let width = 2;
        if (NUM.test(args[i] ?? '')) width = num(args[i++], line, 'outline width', 0);
        set('outline', { color: c, width });
        break;
      }
      case 'crossfade': set('crossfade', time(args[i++], line, w)); break;
      case 'color': {
        const c = str(args[i++], line);
        if (!c || !/^[#\w(),.%\s-]+$/.test(c)) fail(line, "expected a color after 'color'");
        set('color', c);
        break;
      }
      case 'fit':
        if (!['contain', 'cover', 'fill'].includes(args[i])) fail(line, "expected contain, cover or fill after 'fit'");
        set('fit', args[i++]);
        break;
      case 'width': case 'height':
        if (!/^\d+(?:\.\d+)?%?$/.test(args[i] ?? '')) fail(line, `expected a size in pixels or % after '${w}'`);
        set(w, args[i++]);
        break;
      case 'position': {
        const a = args[i];
        if (POSITIONS.includes(a)) { set('position', a); i++; break; }
        const pct = /^(-?\d+(?:\.\d+)?)%$/;
        const x = pct.exec(a ?? ''), y = pct.exec(args[i + 1] ?? '');
        if (!x || !y) fail(line, `expected ${POSITIONS.join('|')} or 'X% Y%' after 'position'`);
        set('position', { x: +x[1], y: +y[1] });
        i += 2;
        break;
      }
      case 'fade': {
        // fade in T out T | fade out T
        let any = false;
        while (args[i] === 'in' || args[i] === 'out') {
          const which = args[i++];
          set(which === 'in' ? 'fadeIn' : 'fadeOut', time(args[i++], line, `fade ${which}`), `fade ${which}`);
          any = true;
        }
        if (!any) fail(line, "expected 'fade in TIME', 'fade out TIME' or 'fade in TIME out TIME'");
        break;
      }
    }
  }
}

function parseClip(words, line) {
  const [op, ...args] = words;
  const node = { op, line };
  const first = args[0];
  if (first === undefined || (!isQuoted(first) && OPTIONS.has(first) && first !== 'choose')) fail(line, `missing ${op === 'text' ? 'text' : 'media source'}`);
  let rest;
  if (first === 'choose') {
    if (!NAME.test(args[1] || '') && !/^[\w-]+$/.test(args[1] || '')) fail(line, "expected a pool name after 'choose'");
    node.choose = true; node.source = args[1]; rest = args.slice(2);
  } else {
    node.choose = false; node.source = str(first, line); rest = args.slice(1);
  }
  if (op === 'text') { node.value = node.choose ? undefined : node.source; if (!node.choose) node.source = null; }
  parseOptions(node, rest, line);
  return node;
}

/** Rebuild a clip node from its recorded lines: `parts` = [{ words, line }] (head line, then property lines). */
export function buildClip(parts) {
  const node = parseClip(parts[0].words, parts[0].line);
  for (const p of parts.slice(1)) parseOptions(node, p.words, p.line);
  return node;
}
function scanName(parts) {
  for (const p of parts) { const i = p.words.indexOf('as'); if (i >= 0 && NAME.test(p.words[i + 1] || '')) return p.words[i + 1]; }
  return undefined;
}

// Block headers: `every T`, `at T`, `at NAME.start|end [+|- T]`, `after NAME [+|- T]`, `with NAME [+|- T]`.
const REF = /^([A-Za-z_]\w*)(?:\.(start|end))?(?:\s*([+-])\s*(\d+(?:\.\d+)?(?:ms|s|m|h|bars?)))?$/;
function block(op, words, line) {
  const node = { type: op === 'every' ? 'every' : 'at', time: null, ref: null, children: [], line };
  if ((op === 'every' || op === 'at') && words.length === 2 && REF_TOKEN.test(words[1])) { node.timeRef = REF_TOKEN.exec(words[1])[1]; return node; }
  if (op === 'every') {
    if (words.length !== 2 || !isTime(words[1])) fail(line, 'expected every TIME');
    node.time = words[1]; return node;
  }
  const rest = words.slice(1).join(' ');
  if (op === 'at' && /^\d/.test(rest)) {
    if (words.length !== 2 || !isTime(words[1])) fail(line, 'expected at TIME');
    node.time = words[1]; return node;
  }
  const m = REF.exec(rest);
  if (!m) fail(line, op === 'at' ? 'expected at TIME or at NAME.start|end [+|- TIME]' : `expected ${op} NAME [+|- TIME]`);
  const [, name, edge, sign, offset] = m;
  if (op === 'at' && !edge) fail(line, `'at ${name}' needs .start or .end`);
  if (op !== 'at' && edge) fail(line, `'${op}' takes a bare event name (got '${name}.${edge}')`);
  node.ref = { name, edge: op === 'with' ? 'start' : op === 'after' ? 'end' : edge, sign: sign === '-' ? -1 : 1, offset: offset || null };
  return node;
}

function parseFade(args, line) {
  if (args[1] !== 'to') fail(line, 'expected fade TRACK to VALUE over TIME');
  if (args[3] !== 'over') fail(line, args[3] === 'for' ? "fade takes 'over TIME', not 'for'" : 'expected fade TRACK to VALUE over TIME');
  const node = { op: 'fade', track: str(args[0], line), to: num(args[2], line, 'to', 0, 1), duration: time(args[4], line, 'over'), line };
  const rest = args.slice(5);
  if (rest[0] === 'as') {
    if (!NAME.test(rest[1] || '')) fail(line, "expected a name after 'as'");
    node.name = rest[1]; rest.splice(0, 2);
  }
  if (rest.length) fail(line, rest[0] === 'for' ? "fade takes 'over TIME', not 'for'" : `unexpected '${rest[0]}' after fade`);
  return node;
}

// --- Parser ------------------------------------------------------------------------------------
const TOP = ['show', 'bpm', 'key', 'seed', 'duration', 'size', 'fps', 'css'];

export function parse(source, { module = false } = {}) {
  const doc = {
    title: 'Untitled', bpm: 85, key: 'Am', seed: 'fixed', duration: 120,
    width: 1920, height: 1080, fps: 30, pools: {}, tracks: {}, names: {}, nodes: [],
    decls: [], includes: [], sequences: {}, css: [], initials: [],
  };
  const stack = [{ indent: -1, type: 'root', nodes: doc.nodes }];
  const register = (node, line) => {
    if (!node.name) return;
    if (doc.names[node.name]) fail(line, `duplicate event name '${node.name}' (first used on line ${doc.names[node.name]})`);
    doc.names[node.name] = node.line;
  };
  for (const [i, raw] of source.split(/\r?\n/).entries()) {
    const line = i + 1;
    if (!raw.trim() || raw.trimStart().startsWith('#')) continue;
    if (/\t/.test(raw)) fail(line, 'use spaces, not tabs');
    const indent = raw.match(/^ */)[0].length;
    const words = lex(raw.trim());
    if (!words.length) continue;
    const op = words[0];
    while (stack.length > 1 && indent <= stack.at(-1).indent) stack.pop();
    const parent = stack.at(-1);

    if (parent.type === 'pool') {
      if (words.length !== 1 || !isQuoted(words[0])) fail(line, 'pool entries must be quoted strings');
      parent.items.push(str(words[0], line));
      continue;
    }
    if (parent.type === 'animation') {
      if (parent.frameIndent != null && indent !== parent.frameIndent) fail(line, 'keyframes must have the same indentation');
      parent.frameIndent = indent;
      const frame = { words, line };
      if (!words.some(isRefToken)) parseKeyframe(parent.animation.property, words, line);
      parent.animation.frames.push(frame);
      continue;
    }
    if (parent.type === 'clip' && op === 'animate') {
      if (parent.node.op === 'audio') fail(line, 'audio clips cannot have visual animations');
      if (words.length !== 2 || !ANIMATABLE.includes(words[1])) fail(line, `expected animate ${ANIMATABLE.join('|')}`);
      const node = parent.node; node.animations ??= [];
      if (node.animations.some(a => a.property === words[1])) fail(line, `duplicate animation '${words[1]}'`);
      const animation = { property: words[1], line, frames: [] }; node.animations.push(animation);
      stack.push({ type: 'animation', animation, indent });
      continue;
    }
    if (parent.type === 'clip') { // property line: one or more options for the clip above
      if (!OPTIONS.has(op)) fail(line, `unknown property '${op}' for ${parent.node.op} (line ${parent.node.line})`);
      const had = parent.node.name, n = parent.node;
      n.parts.push({ words, line });
      if (words.some(isRefToken)) n.lazy = true;
      if (n.lazy) { n.name ??= scanName([{ words }]); }
      else parseOptions(n, words, line);
      if (n.name && !had) register(n, line);
      continue;
    }
    if (parent.type === 'decl') { // value lines under `var NAME` / `const NAME` / `param NAME`: array items or `key value` entries
      const d = parent.decl;
      if (words.length === 1) { if (d.entries.length) fail(line, 'cannot mix list items and key/value entries'); d.items.push(valueOf(words[0], line)); }
      else if (words.length === 2 && DECL_NAME.test(words[0]) && !words[0].includes('.')) {
        if (d.items.length) fail(line, 'cannot mix list items and key/value entries');
        if (d.entries.some(e => e.key === words[0])) fail(line, `duplicate key '${words[0]}'`);
        d.entries.push({ key: words[0], value: valueOf(words[1], line), line });
      } else fail(line, 'expected one value (a list item) or KEY VALUE');
      continue;
    }
    if (parent.type === 'display') {
      if (op !== 'param' || words.length !== 3 || !DECL_NAME.test(words[1]) || words[1].includes('.')) fail(line, "expected 'param NAME VALUE' under display");
      if (parent.node.params.some(p => p.name === words[1])) fail(line, `duplicate param '${words[1]}'`);
      parent.node.params.push({ name: words[1], value: valueOf(words[2], line), line });
      continue;
    }
    if (op === 'initial') {
      if (parent.type !== 'root' || module) fail(line, "'initial' belongs at the top level of the main file");
      if (!DECL_NAME.test(words[1] || '')) fail(line, "expected a variable name after 'initial'");
      if (doc.initials.some(item => item.name === words[1])) fail(line, `duplicate initial value '${words[1]}'`);
      let value;
      try { const span = initialValueSpan(raw); value = JSON.parse(raw.slice(span.start, span.end)); }
      catch { fail(line, "expected a JSON value after the initial variable name"); }
      doc.initials.push({ name: words[1], value, line });
      continue;
    }
    if (op === 'const' || op === 'param' || op === 'var') {
      if (parent.type !== 'root') fail(line, `${op} must be top level`);
      if (!DECL_NAME.test(words[1] || '')) fail(line, `expected a name after '${op}'`);
      const decl = { kind: op, name: words[1], line, value: undefined, items: [], entries: [] };
      if (words.length > 3) fail(line, `unexpected '${words[3]}' after ${op} value`);
      if (words.length === 3) decl.value = valueOf(words[2], line);
      if (doc.decls.some(d => d.name === decl.name)) fail(line, `duplicate ${op} '${decl.name}'`);
      doc.decls.push(decl);
      stack.push({ type: 'decl', indent, decl });
      continue;
    }
    if (op === 'include') {
      if (parent.type !== 'root') fail(line, 'include must be top level');
      const a = words.slice(1);
      if (!a.length || !isQuoted(a[0])) fail(line, "expected include \"path.qew\" [as NAME]");
      const inc = { path: str(a[0], line), alias: null, line };
      if (a.length > 1) {
        if (a[1] !== 'as' || !NAME.test(a[2] || '') || a.length !== 3) fail(line, "expected include \"path.qew\" [as NAME]");
        inc.alias = a[2];
      }
      if (doc.includes.some(i => (i.alias ?? i.path) === (inc.alias ?? inc.path) && i.alias)) fail(line, `duplicate include alias '${inc.alias}'`);
      doc.includes.push(inc);
      continue;
    }
    if (op === 'sequence') {
      if (parent.type !== 'root') fail(line, 'sequence must be top level');
      const m = /^sequence\s+([A-Za-z_][\w-]*)\s*\(([^()]*)\)\s*(?:#\s.*)?$/.exec(raw.trim());
      if (!m) fail(line, 'expected sequence NAME(param, ...)');
      if (doc.sequences[m[1]]) fail(line, `duplicate sequence '${m[1]}'`);
      const ps = m[2].trim() ? m[2].split(',').map(x => x.trim()) : [];
      for (const x of ps) if (!/^[A-Za-z_]\w*$/.test(x)) fail(line, `invalid sequence parameter '${x}'`);
      if (new Set(ps).size !== ps.length) fail(line, 'duplicate sequence parameter');
      const seq = { name: m[1], params: ps, nodes: [], line };
      doc.sequences[m[1]] = seq;
      stack.push({ type: 'block', nodes: seq.nodes, indent });
      continue;
    }
    if (op === 'use') {
      if (parent.type === 'root') fail(line, "'use' must be inside an at/every/after/with block");
      const m = new RegExp(`^use\\s+(${PATH})\\s*\\((.*)\\)\\s*(?:as\\s+([A-Za-z_]\\w*))?\\s*(?:#\\s.*)?$`).exec(raw.trim());
      if (!m) fail(line, 'expected use NAME(arg, ...) [as INSTANCE]');
      const node = { op: 'use', seq: m[1], args: splitArgs(m[2], line).map(a => valueOf(a, line)), instance: m[3] ?? null, line };
      if (node.instance) register({ name: node.instance, line }, line);
      parent.nodes.push(node);
      continue;
    }
    if (op === 'display') {
      if (parent.type === 'root') fail(line, "'display' must be inside an at/every/after/with block");
      const w = words.slice(1);
      if (!new RegExp(`^${PATH}$`).test(w[0] || '') || (w.length > 1 && (w[1] !== 'as' || !NAME.test(w[2] || '') || w.length !== 3))) fail(line, 'expected display NAME [as INSTANCE]');
      const node = { op: 'display', module: w[0], instance: w[2] ?? null, params: [], line };
      if (node.instance) register({ name: node.instance, line }, line);
      parent.nodes.push(node);
      stack.push({ type: 'display', indent, node });
      continue;
    }
    if (TOP.includes(op)) {
      if (parent.type !== 'root') fail(line, `${op} must be top level`);
      const v = words[1];
      if (v === undefined) fail(line, `missing ${op} value`);
      if (words.length > 2) fail(line, `unexpected '${words[2]}' after ${op}`);
      if (op === 'show') doc.title = str(v, line);
      else if (op === 'css') {
        if (module) fail(line, "'css' belongs in the main file, not in an included file");
        const path = str(v, line).trim();
        if (!path || /^\s*javascript:/i.test(path)) fail(line, "expected a stylesheet path after 'css'");
        if (!doc.css.some(c => c.path === path)) doc.css.push({ path, line });
      }
      else if (op === 'bpm') { doc.bpm = Number(v); if (!(doc.bpm > 0 && doc.bpm <= 300)) fail(line, 'BPM out of range'); }
      else if (op === 'key') doc.key = str(v, line);
      else if (op === 'seed') { if (!['fixed', 'daily', 'per-airing', 'session'].includes(v)) fail(line, 'unknown seed mode'); doc.seed = v; }
      else if (op === 'duration') { if (!isTime(v)) fail(line, "expected a duration after 'duration'"); doc.duration = seconds(v, doc.bpm); }
      else if (op === 'size') {
        const m = /^(\d+)x(\d+)$/.exec(v);
        if (!m || +m[1] < 1 || +m[2] < 1) fail(line, "expected size WIDTHxHEIGHT, e.g. 'size 1920x1080'");
        doc.width = +m[1]; doc.height = +m[2];
      } else if (op === 'fps') doc.fps = num(v, line, 'fps', 1, 240);
    } else if (op === 'track') {
      if (parent.type !== 'root') fail(line, 'track must be top level');
      if (!words[1] || words[2] !== 'layer' || words.length !== 4) fail(line, 'expected track NAME layer N');
      const name = str(words[1], line);
      if (name in doc.tracks) fail(line, `duplicate track declaration '${name}'`);
      doc.tracks[name] = { layer: num(words[3], line, 'layer'), line };
    } else if (op === 'pool') {
      const name = words[1];
      if (!/^[\w-]+$/.test(name || '')) fail(line, 'invalid pool name');
      if (doc.pools[name]) fail(line, 'duplicate pool');
      doc.pools[name] = [];
      stack.push({ type: 'pool', indent, items: doc.pools[name] });
    } else if (op === 'every' || op === 'at' || op === 'after' || op === 'with') {
      const node = block(op, words, line);
      parent.nodes.push(node);
      stack.push({ type: 'block', nodes: node.children, indent });
    } else if (op === 'fade') {
      const node = parseFade(words.slice(1), line);
      register(node, line);
      parent.nodes.push(node);
    } else if (op === 'stop') {
      if (words.length > 1) fail(line, `unexpected '${words[1]}' after stop`);
      parent.nodes.push({ op, line });
    } else if (CLASS[op]) {
      const lazy = words.some(isRefToken);
      const node = lazy ? { op, line, lazy: true, name: scanName([{ words }]) } : parseClip(words, line);
      node.parts = [{ words, line }];
      register(node, line);
      parent.nodes.push(node);
      stack.push({ type: 'clip', indent, node });
    } else fail(line, `unknown instruction '${op}'`);
  }
  if (!doc.nodes.length && !module && !doc.includes.length) throw new Error('No timeline instructions found');
  return doc;
}
