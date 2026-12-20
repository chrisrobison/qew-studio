/*! @qew-studio/qew-playground 0.5.0 | MIT | https://github.com/chrisrobison/qew-studio */
(() => {
'use strict';
// --- core/time.js
const { QewError, fail, seconds, isTime, clamp } = (() => {
// Qew Core: time parsing and shared error type. No DOM, no I/O.

class QewError extends Error {
  /** `file` is set for errors in an included file (path relative to the entry file); the entry file's errors stay `Line N: ...`. */
  constructor(line, detail, file = null) {
    super(`${file ? `${file}: ` : ''}${line ? `Line ${line}: ` : ''}${detail}`);
    this.name = 'QewError';
    this.line = line || null;
    this.file = file;
    this.detail = detail;
  }
}
const fail = (line, msg, file = null) => { throw new QewError(line, msg, file); };

const UNIT = { ms: .001, s: 1, m: 60, h: 3600 };

/** Convert '1.5s', '250ms', '2m', '1h', '4 bars' (4/4) or a number of seconds into seconds. */
function seconds(token, bpm = 85) {
  if (typeof token === 'number') return token;
  const m = /^(\d+(?:\.\d+)?)(ms|s|m|h|bars?)$/.exec(String(token ?? '').replace(/\s+/g, ''));
  if (!m) throw new Error(`Invalid duration '${token}'`);
  return +m[1] * (m[2].startsWith('bar') ? 240 / bpm : UNIT[m[2]]);
}

const isTime = t => /^\d+(?:\.\d+)?(?:ms|s|m|h|bars?)$/.test(String(t ?? ''));
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
return { QewError, fail, seconds, isTime, clamp };
})();

// --- core/animation.js
const { ANIMATABLE, EASINGS, POSITION_ANCHORS, isAnimationTime, animationSeconds, parseKeyframe, easeProgress, sampleKeyframes, animatedProps, decimalLiteral } = (() => {
// Pure clip-local animation. Incoming-keyframe easing and endpoint holds make every seek
// a function of time, with no accumulated transforms or browser animation clocks.

const ANIMATABLE = ['position', 'scale', 'rotation', 'opacity'];
const EASINGS = ['linear', 'ease-in', 'ease-out', 'ease-in-out'];
const POSITION_ANCHORS = {
  center: [50, 50, 'center'], top: [50, 0, 'center'], bottom: [50, 100, 'center'], left: [0, 50, 'left'], right: [100, 50, 'right'],
  'top-left': [0, 0, 'left'], 'top-right': [100, 0, 'right'], 'bottom-left': [0, 100, 'left'], 'bottom-right': [100, 100, 'right'],
};
const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/;
const PERCENT = /^(-?(?:\d+\.?\d*|\.\d+))%$/;
const isAnimationTime = token => typeof token === 'string' && isTime(token.replace(/^-/, ''));
const animationSeconds = (token, bpm) => (token.startsWith('-') ? -1 : 1) * seconds(token.replace(/^-/, ''), bpm);

/** Parse a resolved frame; references are resolved by the ordinary typed linker first. */
function parseKeyframe(property, words, line) {
  const size = property === 'position' ? 3 : 2;
  if (!ANIMATABLE.includes(property)) fail(line, `cannot animate '${property}'`);
  if (!isAnimationTime(words[0]) || words.length < size || words.length > size + 1) fail(line, `expected TIME ${property === 'position' ? 'X% Y%' : 'VALUE'} [EASING]`);
  const easing = words[size] ?? 'linear';
  if (!EASINGS.includes(easing)) fail(line, `expected ${EASINGS.join('|')} easing`);
  let value;
  if (property === 'position') {
    const x = PERCENT.exec(words[1]), y = PERCENT.exec(words[2]);
    if (!x || !y || !Number.isFinite(+x[1]) || !Number.isFinite(+y[1])) fail(line, 'animated position needs finite X% Y% coordinates');
    value = { x: +x[1], y: +y[1] };
  } else {
    value = Number(words[1]);
    if (!NUMBER.test(words[1]) || !Number.isFinite(value)) fail(line, `animated ${property} needs a finite number`);
    if ((property === 'opacity' && (value < 0 || value > 1)) || (property === 'scale' && value < 0)) fail(line, `${property} must be ${property === 'opacity' ? 'between 0 and 1' : 'non-negative'}`);
  }
  return { time: words[0], value, easing, line };
}
function easeProgress(value, easing = 'linear') {
  const t = Math.max(0, Math.min(1, value));
  if (easing === 'ease-in') return t * t;
  if (easing === 'ease-out') return 1 - (1 - t) ** 2;
  if (easing === 'ease-in-out') return t < .5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2;
  return t;
}
function sampleKeyframes(frames, time) {
  if (time <= frames[0].time) return frames[0].value;
  for (let i = 1; i < frames.length; i++) {
    const b = frames[i], a = frames[i - 1];
    if (time > b.time) continue;
    const progress = easeProgress((time - a.time) / (b.time - a.time), b.easing);
    const mix = (x, y) => x + (y - x) * progress;
    return typeof a.value === 'number' ? mix(a.value, b.value) : { x: mix(a.value.x, b.value.x), y: mix(a.value.y, b.value.y) };
  }
  return frames.at(-1).value;
}
function animatedProps(clip, localTime) {
  if (!clip.animations?.length) return clip.props;
  const props = { ...clip.props };
  for (const animation of clip.animations) props[animation.property] = sampleKeyframes(animation.keyframes, localTime);
  return props;
}

// Decimal literals keep tiny/sub-millisecond keys valid (the language does not use exponent notation).
const decimalLiteral = value => {
  const text = String(value); if (!text.includes('e')) return text;
  const [mantissa, exponent] = text.split('e'), sign = mantissa.startsWith('-') ? '-' : '';
  const unsigned = mantissa.replace(/^-/, ''), digits = unsigned.replace('.', '');
  const point = (unsigned.includes('.') ? unsigned.indexOf('.') : unsigned.length) + Number(exponent);
  return sign + (point <= 0 ? '0.' + '0'.repeat(-point) + digits : point >= digits.length ? digits + '0'.repeat(point - digits.length) : digits.slice(0,point) + '.' + digits.slice(point));
};
return { ANIMATABLE, EASINGS, POSITION_ANCHORS, isAnimationTime, animationSeconds, parseKeyframe, easeProgress, sampleKeyframes, animatedProps, decimalLiteral };
})();

// --- core/parser.js
const { lex, lexSpans, initialValueSpan, PATH, REF_TOKEN, INTERP, isRefToken, DEFAULT_TRACK, APPLIES, buildClip, parse } = (() => {
// Qew Core: source text -> abstract syntax tree. Indentation-based, strict, line-numbered errors.


// --- Lexer -------------------------------------------------------------------------------------
// Tokens are "quoted strings" or whitespace-separated words. A `#` followed by whitespace (or end of
// line) starts a comment; `#fff` is an ordinary word. `4 bars` / `500 ms` are merged into one token.
const TOKEN = /"(?:\\.|[^"\\])*"|#(?:\s.*)?$|\S+/g;
function lex(s) {
  const out = [];
  for (const [t] of s.matchAll(TOKEN)) {
    if (/^#(\s|$)/.test(t)) break;
    if (/^(ms|s|m|h|bars?)$/.test(t) && /^-?\d+(?:\.\d+)?$/.test(out.at(-1) || '')) out[out.length - 1] += t;
    else out.push(t);
  }
  return out;
}
/** Like lex(), but each token is { text, start, end } with its position in the line (a merged `4 bars` spans both words). */
function lexSpans(s) {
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
function initialValueSpan(raw) {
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
const PATH = '[A-Za-z_][\\w-]*(?:\\.[A-Za-z_][\\w-]*)*';
const REF_TOKEN = new RegExp(`^\\$(${PATH})$`);
const INTERP = new RegExp(`(\\$\\$\\{)|\\$\\{\\s*(${PATH})\\s*\\}`, 'g');
const isRefToken = t => REF_TOKEN.test(t) || (isQuoted(t) && /\$\{/.test(t));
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
const DEFAULT_TRACK = { video: 'background', audio: 'music', image: 'overlay', text: 'text' };
const POSITIONS = ['center', 'top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];
// option -> classes it applies to (undefined = all)
const APPLIES = {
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
function buildClip(parts) {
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

function parse(source, { module = false } = {}) {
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
return { lex, lexSpans, initialValueSpan, PATH, REF_TOKEN, INTERP, isRefToken, DEFAULT_TRACK, APPLIES, buildClip, parse };
})();

// --- core/evaluator.js
const { clipLevels, evaluate, mediaPosition, boundText } = (() => {
// Qew Core: deterministic evaluation of a normalized timeline at time t. Pure; no state, no clock.


const ramp = (x, d) => d > 0 ? clamp(x / d, 0, 1) : 1;

/** Level of fade automation at t: each fade ramps linearly from the value the previous one left. */
function level(clip, t) {
  const autos = clip.automation;
  const at = (k, time) => {
    if (k < 0) return clip.type === 'audio' ? clip.props.volume : 1;
    const a = autos[k];
    if (time >= a.end) return a.to;
    const from = at(k - 1, a.start);
    return from + (a.to - from) * ramp(time - a.start, a.end - a.start);
  };
  let k = -1;
  while (k + 1 < autos.length && autos[k + 1].start <= t) k++;
  return at(k, t);
}

/** Opacity and volume of one clip at t. Assumes start <= t < end. */
function clipLevels(clip, t, props = animatedProps(clip, t - clip.start)) {
  const inT = clip.transitions.in, outT = clip.transitions.out;
  const gIn = inT ? ramp(t - clip.start, inT.duration) : 1;
  const gOut = outT ? ramp(clip.end - t, outT.duration) : 1;
  const L = level(clip, t), p = props, type = clip.type;
  // Visual crossfade: the outgoing clip stays opaque underneath while the incoming one fades in on top
  // (a true dissolve). Audio crossfade ramps both sides.
  const visOut = outT?.type === 'crossfade' ? 1 : gOut;
  // Audio gain follows `curve`: linear ramps, or equal-power (sine/cosine) so a crossfade keeps constant loudness.
  const g = x => p.curve === 'equal-power' ? Math.sin(x * Math.PI / 2) : x;
  const out = { opacity: 0, volume: 0 };
  if (type !== 'audio') out.opacity = p.opacity * L * gIn * visOut;
  if (type === 'audio') out.volume = L * g(gIn) * g(gOut);
  if (type === 'video') out.volume = p.volume * L * g(gIn) * g(gOut);
  return out;
}

/**
 * The complete state of the composition at time t (seconds).
 * A clip is active on the half-open interval [start, end). At t >= duration the composition has ended.
 * `layers` are in paint order (lowest first); audio-only clips are included (opacity 0).
 * `context.variables` supplies runtime variable values (see SPEC §11); the same timeline, time and context always give the same result.
 */
function evaluate(timeline, t, context = {}) {
  const { duration } = timeline.composition;
  // Runtime variables: `context.variables` (current values) over the timeline's declared initial values. Pure: the
  // caller supplies the values; nothing here reads a clock, the DOM or the network.
  const live = context.variables ?? {}, initial = timeline.variables ?? {};
  const get = name => Object.hasOwn(live, name) ? live[name] : initial[name]?.value;
  const time = clamp(Number.isFinite(t) ? t : 0, 0, duration);
  const ended = time >= duration;
  const z = new Map(timeline.tracks.map((tr, i) => [tr.id, i]));
  const layers = [];
  if (!ended) {
    for (const c of timeline.clips) {
      if (c.start > time) break; // clips are sorted by start
      if (time >= c.end) continue;
      const props = animatedProps(c, time - c.start);
      const { opacity, volume } = clipLevels(c, time, props);
      const position = c.animations?.some(a => a.property === 'position') ? props.position : null;
      const motion = position || props.scale != null || props.rotation != null ? { position, scale: props.scale ?? 1, rotation: props.rotation ?? 0 } : null;
      layers.push({
        id: c.id, name: c.name, line: c.line, track: c.track, type: c.type, source: c.source, text: c.bind ? boundText(c.bind, get) : c.text,
        start: c.start, end: c.end, localTime: time - c.start, remaining: c.end - time,
        z: z.get(c.track), opacity, volume, props, ...(motion ? { motion } : {}),
      });
    }
    layers.sort((a, b) => a.z - b.z || a.start - b.start);
  }
  return { time, duration, ended, layers };
}

/**
 * Where in its media file a clip should be at `localTime` seconds into the clip: honours `from` (in-point),
 * `rate` and `loop`. `mediaDuration` may be unknown (NaN/undefined) before metadata loads.
 * Returns { position, finished } with position in media seconds.
 */
function mediaPosition(props, localTime, mediaDuration) {
  const from = props.from ?? 0, rate = props.rate ?? 1;
  let pos = from + localTime * rate;
  const known = Number.isFinite(mediaDuration) && mediaDuration > 0;
  if (!known) return { position: pos, finished: false };
  const span = mediaDuration - from;
  if (props.loop && span > 0) return { position: from + ((pos - from) % span), finished: false };
  if (pos >= mediaDuration) return { position: mediaDuration, finished: true };
  return { position: pos, finished: false };
}

/** The text a binding shows. `get(name)` supplies a variable's value (initial values here, live values in the evaluator). */
function boundText(parts, get) {
  return parts.map(p => {
    if (typeof p === 'string') return p;
    let v = get(p.var);
    for (const seg of p.path ?? []) v = v?.[seg];
    return v == null ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? '' : String(v);
  }).join('');
}
return { clipLevels, evaluate, mediaPosition, boundText };
})();

// --- core/variables.js
const { copyVariableValue, variableDeclaration, checkedVariableValue, withVariableValues } = (() => {
// Validated JSON state shared by source defaults, live player values and frozen output timelines.
// Clone at API boundaries so callers cannot change state by mutating a supplied object.
function copyVariableValue(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'object' || seen.has(value)) throw new TypeError('Variable values must be finite JSON values without cycles');
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== null && Object.getPrototypeOf(prototype) !== null) throw new TypeError('Variable objects must be plain objects');
  seen.add(value);
  try {
    return Array.isArray(value) ? value.map(v => copyVariableValue(v, seen))
      : Object.fromEntries(Object.entries(value).map(([key, v]) => [key, copyVariableValue(v, seen)]));
  } finally { seen.delete(value); }
}

function variableDeclaration(timeline, name) {
  if (typeof name !== 'string') throw new TypeError('A variable name must be a string');
  if (!Object.hasOwn(timeline.variables ?? {}, name)) throw new RangeError(`Unknown runtime variable '${name}'`);
  return timeline.variables[name];
}

function checkedVariableValue(timeline, name, value) {
  const declaration = variableDeclaration(timeline, name);
  const expected = declaration.type === 'array' ? 'array' : ['color', 'time'].includes(declaration.type) ? 'string' : declaration.type;
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (actual !== expected) throw new TypeError(`Variable '${name}' expects ${expected}, got ${actual}`);
  return copyVariableValue(value);
}

/** Freeze a validated set of live values into an independent, renderer-ready timeline. */
function withVariableValues(timeline, values = {}) {
  if (!values || Array.isArray(values) || typeof values !== 'object') throw new TypeError('Variable values must be an object keyed by variable name');
  const checked = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, checkedVariableValue(timeline, name, value)]));
  const snapshot = structuredClone(timeline);
  for (const [name, value] of Object.entries(checked)) snapshot.variables[name].value = value;
  for (const clip of snapshot.clips) if (clip.bind) clip.text = boundText(clip.bind, name => snapshot.variables[name]?.value);
  return snapshot;
}
return { copyVariableValue, variableDeclaration, checkedVariableValue, withVariableValues };
})();

// --- core/link.js
const { typeOf, joinPath, link } = (() => {
// Qew Core: the linker. Pure and synchronous (no I/O). It takes a parsed document, whose `include`s have already been
// attached as parsed documents by the loader layer (packages/loader), and produces a plain document that the
// compiler understands:
//   * const / param / var resolved (types checked, cycles and undefined names reported with file and line),
//   * `sequence` and `use` expanded per instance, `display` expanded per included-module instance,
//   * `$ref` and `${ref}` substituted as *typed values in the token stream* (never as text before parsing),
//   * runtime variables kept as bindings (`bind` templates) with their initial values listed in `variables`,
//   * names, tracks, pools and media paths qualified by instance and by the file that declared them.





const TIME_RE = /^\d+(?:\.\d+)?(?:ms|s|m|h|bars?)$/;
const COLOR = /^#[0-9a-fA-F]{3,8}$/;
const MAX_DEPTH = 32;

/** The Qew type name of a resolved value. */
function typeOf(v, tag) {
  if (tag) return tag;
  if (Array.isArray(v)) return 'array';
  if (v === null) return 'null';
  if (typeof v === 'object') return 'object';
  if (typeof v === 'string') return COLOR.test(v) ? 'color' : 'string';
  return typeof v; // number | boolean
}
const TEXTY = new Set(['string', 'color', 'time']);
const compatible = (want, got) => want === got || (TEXTY.has(want) && TEXTY.has(got));

// Join a path relative to the file that declared it onto the entry file's directory (posix, no I/O).
function joinPath(dir, p) {
  if (!dir || /^([a-z][a-z0-9+.-]*:|\/|#)/i.test(p)) return p;
  if (/^[a-z][a-z0-9+.-]*:/i.test(dir)) return new URL(p, dir + '/').href;
  const out = [];
  for (const seg of `${dir}/${p}`.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..' && out.length && out.at(-1) !== '..') out.pop(); else out.push(seg);
  }
  return (dir.startsWith('/') ? '/' : '') + out.join('/');
}

const E = (line, msg, file) => fail(line, msg, file ?? null);

/**
 * @param doc    parsed document (`parse()`), includes carrying `.module` (a parsed document with `.file` / `.dir`)
 * @param opts   { params: { name: value } } values for the entry file's `param`s
 */
function link(doc, { params = {} } = {}) {
  const ctx = { vars: new Map(), pools: {}, tracks: { ...doc.tracks }, instances: new Set(), statics: new Map(), trail: [], pending: [], seqCount: {}, depth: 0 };
  for (const [name, p] of Object.entries(doc.pools)) ctx.pools[name] = p;

  const overrides = new Map();
  for (const [k, v] of Object.entries(params ?? {})) overrides.set(k, { value: v, type: typeOf(v) });
  const root = makeScope(ctx, doc, { overrides, file: null, dir: '' });
  registerVars(ctx, root);
  const nodes = expandNodes(ctx, doc.nodes, root, null);
  for (const run of ctx.pending) run();
  // Entry-file defaults address the final namespace, so instances of a shared file can start differently.
  const declarations = { variables: Object.fromEntries([...ctx.vars].map(([name, entry]) => [name, { type: entry.type, value: entry.value }])) };
  for (const initial of doc.initials ?? []) {
    try { const value = checkedVariableValue(declarations, initial.name, initial.value); ctx.vars.get(initial.name).value = value; }
    catch (err) { E(initial.line, err.message); }
  }
  const refreshBindings = list => { for (const node of list) {
    if (node.bind) node.value = boundText(node.bind, name => ctx.vars.get(name)?.value);
    if (node.children) refreshBindings(node.children);
  } };
  refreshBindings(nodes);

  // Event names are file-global (after qualification): rebuild the registry and reject collisions.
  const names = {};
  (function walk(list) {
    for (const n of list) {
      if (n.name) {
        if (names[n.name]) E(n.line, `duplicate event name '${n.name}'`, n.file);
        names[n.name] = n.line;
      }
      if (n.children) walk(n.children);
    }
  })(nodes);

  const variables = {};
  for (const [name, e] of ctx.vars) variables[name] = { value: e.value, type: e.type };
  const resolvedParams = {};
  for (const [key, e] of root.decl) if (e.decl.kind === 'param') { resolveEntry(ctx, root, key); resolvedParams[key] = e.value; }
  return { ...doc, nodes, names, pools: ctx.pools, tracks: ctx.tracks, variables, resolvedParams, linked: true };
}

// --- Scopes --------------------------------------------------------------------------------------------------
function makeScope(ctx, doc, { parent = null, overrides = null, varPrefix = '', namePrefix = '', trackPrefix = '', poolPrefix = '', file = null, dir = '' } = {}) {
  const scope = { decl: new Map(), seqs: new Map(), mods: new Map(), pools: new Set(), parent, varPrefix, namePrefix, trackPrefix, poolPrefix, file, dir, doc };
  absorb(ctx, scope, doc, file, dir);
  // Dotted names form namespaces; a name cannot be both a value and a namespace.
  const keys = [...scope.decl.keys()];
  for (const a of keys) for (const b of keys) if (a !== b && b.startsWith(`${a}.`)) {
    E(scope.decl.get(b).decl.line, `'${b}' conflicts with '${a}' (line ${scope.decl.get(a).decl.line}): a name cannot be both a value and a namespace`, scope.decl.get(b).file);
  }
  for (const [k, o] of overrides ?? []) {
    const e = scope.decl.get(k);
    if (!e || e.decl.kind !== 'param') fail(null, `unknown parameter '${k}'${file ? ` for ${file}` : ''}`);
    e.override = o;
  }
  return scope;
}

/** Merge a document's definitions into a scope (for the document itself and for unaliased includes). */
function absorb(ctx, scope, doc, file, dir) {
  for (const d of doc.decls) {
    const prev = scope.decl.get(d.name);
    if (prev) E(d.line, `'${d.name}' is already declared${prev.file ? ` in ${prev.file}` : ` on line ${prev.decl.line}`}`, file);
    scope.decl.set(d.name, { decl: d, file, dir, state: 'idle', value: undefined, type: undefined });
  }
  for (const s of Object.values(doc.sequences)) {
    if (scope.seqs.has(s.name)) E(s.line, `sequence '${s.name}' is already defined`, file);
    scope.seqs.set(s.name, { seq: s, defScope: scope, dir, file });
  }
  for (const name of Object.keys(doc.pools)) scope.pools.add(name);
  for (const inc of doc.includes) {
    if (!inc.module) E(inc.line, `include "${inc.path}" has not been loaded; compile through the project loader (loadProject) to use include`, file);
    if (inc.alias) {
      if (scope.mods.has(inc.alias)) E(inc.line, `duplicate include alias '${inc.alias}'`, file);
      scope.mods.set(inc.alias, { doc: inc.module, dir: inc.module.dir ?? '', file: inc.module.file ?? inc.path, line: inc.line });
    } else {
      if (inc.module.nodes.length) E(inc.line, `'${inc.path}' contains timeline instructions; include it 'as NAME' and use 'display NAME', or move its definitions into a definitions-only file`, file);
      absorb(ctx, scope, inc.module, inc.module.file ?? inc.path, inc.module.dir ?? '');
      for (const [n, t] of Object.entries(inc.module.tracks)) ctx.tracks[scope.trackPrefix + n] ??= t;
      for (const [n, p] of Object.entries(inc.module.pools)) ctx.pools[scope.poolPrefix + n] ??= p;
    }
  }
}

/** A module's definitions with default parameters and no instance: what `$ns.CONST` and `use ns.seq()` see. */
function staticScope(ctx, mod) {
  if (!ctx.statics.has(mod.doc)) ctx.statics.set(mod.doc, makeScope(ctx, mod.doc, { file: mod.file, dir: mod.dir }));
  return ctx.statics.get(mod.doc);
}

/** Resolve every declaration now (so unused ones are validated too) and publish the scope's runtime variables. */
function registerVars(ctx, scope) {
  for (const [key, e] of scope.decl) {
    resolveEntry(ctx, scope, key);
    if (e.decl.kind === 'var') ctx.vars.set(scope.varPrefix + key, e);
  }
}

// --- Values ----------------------------------------------------------------------------------------------------
function resolveEntry(ctx, scope, key) {
  const e = scope.decl.get(key);
  if (e.state === 'done') return e;
  if (e.state === 'busy') {
    const at = ctx.trail.indexOf(e);
    E(e.decl.line, `circular reference: ${[...ctx.trail.slice(at), e].map(x => x.decl.name).join(' → ')}`, e.file);
  }
  e.state = 'busy'; ctx.trail.push(e);
  try {
    const { decl } = e;
    let got;
    if (decl.kind === 'param' && e.override) got = { value: e.override.value, type: e.override.type };
    else if (decl.value !== undefined) got = evalValue(ctx, scope, decl.value, decl.line, e.file);
    else if (decl.items.length || decl.entries.length || decl.kind === 'var') {
      if (decl.entries.length) {
        const value = {};
        for (const en of decl.entries) value[en.key] = evalValue(ctx, scope, en.value, en.line, e.file).value;
        got = { value, type: 'object' };
      } else got = { value: decl.items.map(it => evalValue(ctx, scope, it, decl.line, e.file).value), type: 'array' };
    } else if (decl.kind === 'param') E(decl.line, `parameter '${decl.name}' has no default and no value was supplied`, e.file);
    else E(decl.line, `${decl.kind} '${decl.name}' needs a value`, e.file);
    if (decl.kind === 'param' && e.override && (decl.value !== undefined || decl.items.length || decl.entries.length)) {
      const def = evalValue(ctx, scope, decl.value ?? (decl.entries.length ? { $obj: decl.entries } : { $arr: decl.items }), decl.line, e.file, true);
      if (def && !compatible(def.type, got.type)) E(decl.line, `parameter '${decl.name}' expects ${def.type}, got ${got.type}`, e.file);
    }
    e.value = got.value; e.type = got.type; e.state = 'done';
  } finally { ctx.trail.pop(); if (e.state === 'busy') e.state = 'idle'; }
  return e;
}

function walk(value, type, rest, path, line, file) {
  for (const seg of rest) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, seg)) E(line, `'$${path}' has no member '${seg}'`, file);
    value = value[seg]; type = undefined;
  }
  return { kind: 'const', value, type: typeOf(value, type) };
}

/** Find `path` ('a.b.c') from `scope` outward. Returns { kind:'const', value, type } | { kind:'var', name, rest } | null. */
function lookup(ctx, scope, path, line, file, { skipVars = false } = {}) {
  const parts = path.split('.');
  for (let s = scope; s; s = s.parent) {
    for (let i = parts.length; i >= 1; i--) {
      const key = parts.slice(0, i).join('.'), e = s.decl.get(key);
      if (!e) continue;
      if (e.decl.kind === 'var') {
        if (skipVars) continue;
        resolveEntry(ctx, s, key);
        return { kind: 'var', name: s.varPrefix + key, rest: parts.slice(i), entry: e };
      }
      resolveEntry(ctx, s, key);
      return walk(e.value, e.type, parts.slice(i), path, line, file);
    }
    const m = parts.length > 1 ? s.mods.get(parts[0]) : null;
    if (m) { const hit = lookup(ctx, staticScope(ctx, m), parts.slice(1).join('.'), line, file, { skipVars: true }); if (hit) return hit; }
  }
  if (!skipVars) {
    for (let i = parts.length; i >= 1; i--) {
      const key = parts.slice(0, i).join('.');
      if (ctx.vars.has(key)) return { kind: 'var', name: key, rest: parts.slice(i), entry: ctx.vars.get(key) };
    }
  }
  return null;
}

/** Interpolate `${ref}` in a string. Returns an array of literal strings and { var, path } bindings. */
function interpolate(ctx, scope, s, line, file) {
  const parts = []; let last = 0;
  const push = x => { if (typeof x === 'string' && typeof parts.at(-1) === 'string') parts[parts.length - 1] += x; else if (x !== '') parts.push(x); };
  for (const m of s.matchAll(INTERP)) {
    push(s.slice(last, m.index)); last = m.index + m[0].length;
    if (m[1]) { push('${'); continue; }
    const hit = lookup(ctx, scope, m[2], line, file);
    if (!hit) E(line, `undefined reference '${m[2]}' in string`, file);
    if (hit.kind === 'var') { checkTextable(hit.entry.value, hit.rest, m[2], line, file); push({ var: hit.name, ...(hit.rest.length ? { path: hit.rest } : {}) }); }
    else if (hit.value !== null && typeof hit.value === 'object') E(line, `cannot interpolate ${hit.type} '${m[2]}' into a string`, file);
    else push(String(hit.value));
  }
  push(s.slice(last));
  return parts;
}
function checkTextable(initial, rest, name, line, file) {
  let v = initial;
  for (const seg of rest) { if (v && typeof v === 'object' && Object.hasOwn(v, seg)) v = v[seg]; else E(line, `'${name}' has no member '${seg}'`, file); }
  if (v !== null && typeof v === 'object' && !Array.isArray(v)) E(line, `cannot show object '${name}' as text`, file);
}

function evalValue(ctx, scope, ast, line, file, quiet = false) {
  if (ast && typeof ast === 'object' && !Array.isArray(ast)) {
    if ('$time' in ast) return { value: ast.$time, type: 'time' };
    if ('$ref' in ast) {
      const hit = lookup(ctx, scope, ast.$ref, line, file, { skipVars: false });
      if (!hit) E(line, `undefined reference '$${ast.$ref}'`, file);
      if (hit.kind === 'var') E(line, `'$${ast.$ref}' is a runtime variable; constants, parameters and variable defaults cannot depend on it`, file);
      return { value: hit.value, type: hit.type };
    }
    if ('$obj' in ast) return { value: Object.fromEntries(ast.$obj.map(e => [e.key, evalValue(ctx, scope, e.value, e.line, file).value])), type: 'object' };
    if ('$arr' in ast) return { value: ast.$arr.map(v => evalValue(ctx, scope, v, line, file).value), type: 'array' };
  }
  if (typeof ast === 'string' && ast.includes('${')) {
    const parts = interpolate(ctx, scope, ast, line, file);
    if (parts.some(p => typeof p !== 'string')) E(line, 'a runtime variable cannot be used in a constant, parameter or variable default', file);
    return { value: parts.join(''), type: 'string' };
  }
  return { value: ast, type: typeOf(ast) };
}

// --- Expansion -------------------------------------------------------------------------------------------------
function expandNodes(ctx, nodes, scope, callerFile) {
  const out = [];
  for (const n of nodes) {
    if (n.op === 'use') out.push(expandUse(ctx, n, scope));
    else if (n.op === 'display') out.push(expandDisplay(ctx, n, scope));
    else if (n.type) { // at | every | after | with
      const c = { ...n, file: scope.file ?? undefined, children: expandNodes(ctx, n.children, scope, callerFile) };
      if (n.ref) c.ref = { ...n.ref, name: scope.namePrefix + n.ref.name, shown: n.ref.name };
      if (n.timeRef) ctx.pending.push(() => {
        const hit = lookup(ctx, scope, n.timeRef, n.line, scope.file);
        if (!hit) E(n.line, `undefined reference '$${n.timeRef}'`, scope.file);
        if (hit.kind === 'var') E(n.line, `'$${n.timeRef}' is a runtime variable; timing must be known at compile time`, scope.file);
        const t = typeof hit.value === 'number' ? `${hit.value}s` : hit.value;
        if (!TIME_RE.test(String(t))) E(n.line, `'$${n.timeRef}' is ${hit.type}, expected a time such as 5s`, scope.file);
        c.time = t;
      });
      out.push(c);
    } else if (n.op === 'fade') {
      const c = { ...n, file: scope.file ?? undefined, track: scope.trackPrefix + n.track };
      if (n.name) c.name = scope.namePrefix + n.name;
      out.push(c);
    } else if (n.op === 'stop') out.push({ ...n, file: scope.file ?? undefined });
    else { // clip
      const c = { ...n, parts: n.parts.map(p => ({ ...p })), file: scope.file ?? undefined };
      ctx.pending.push(() => finalizeClip(ctx, c, scope));
      out.push(c);
    }
  }
  return out;
}

function wrap(children, line, file) { return { type: 'at', time: '0s', ref: null, children, line, file: file ?? undefined }; }

function expandUse(ctx, n, scope) {
  if (++ctx.depth > MAX_DEPTH) E(n.line, 'sequences are nested too deeply (is a sequence using itself?)', scope.file);
  try {
    let found = null;
    for (let s = scope; s && !found; s = s.parent) found = s.seqs.get(n.seq);
    if (!found && n.seq.includes('.')) {
      const [alias, ...rest] = n.seq.split('.');
      for (let s = scope; s && !found; s = s.parent) {
        const m = s.mods.get(alias);
        if (m) found = staticScope(ctx, m).seqs.get(rest.join('.'));
      }
    }
    if (!found) E(n.line, `unknown sequence '${n.seq}'`, scope.file);
    const { seq, defScope } = found;
    if (n.args.length !== seq.params.length) E(n.line, `sequence '${seq.name}' takes ${seq.params.length} argument${seq.params.length === 1 ? '' : 's'} (${seq.params.join(', ') || 'none'}), got ${n.args.length}`, scope.file);
    const inst = n.instance ?? `${seq.name}#${ctx.seqCount[seq.name] = (ctx.seqCount[seq.name] ?? 0) + 1}`;
    const local = makeScope(ctx, { decls: [], sequences: {}, includes: [], pools: {} }, {
      parent: defScope, varPrefix: defScope.varPrefix, namePrefix: scope.namePrefix + inst + '.', trackPrefix: scope.trackPrefix,
      poolPrefix: defScope.poolPrefix, file: found.file, dir: found.dir,
    });
    local.pools = defScope.pools;
    seq.params.forEach((p, i) => {
      const v = evalValue(ctx, scope, n.args[i], n.line, scope.file);
      local.decl.set(p, { decl: { kind: 'const', name: p, line: seq.line }, file: found.file, dir: found.dir, state: 'done', value: v.value, type: v.type });
    });
    return wrap(expandNodes(ctx, seq.nodes, local, scope.file), n.line, scope.file);
  } finally { ctx.depth--; }
}

function expandDisplay(ctx, n, scope) {
  if (++ctx.depth > MAX_DEPTH) E(n.line, 'displays are nested too deeply', scope.file);
  try {
    let mod = null;
    for (let s = scope; s && !mod; s = s.parent) mod = s.mods.get(n.module);
    if (!mod) E(n.line, `unknown component '${n.module}'; include a file with 'include "file.qew" as ${n.module}' first`, scope.file);
    const inst = n.instance ?? n.module;
    const varPrefix = `${scope.varPrefix}${inst}.`;
    if (ctx.instances.has(varPrefix)) E(n.line, `component instance '${scope.namePrefix}${inst}' already exists; name another instance with 'display ${n.module} as NAME'`, scope.file);
    ctx.instances.add(varPrefix);
    const overrides = new Map();
    for (const p of n.params) overrides.set(p.name, evalValue(ctx, scope, p.value, p.line, scope.file));
    let inner;
    try {
      inner = makeScope(ctx, mod.doc, {
        overrides, varPrefix, namePrefix: `${scope.namePrefix}${inst}.`, trackPrefix: `${scope.trackPrefix}${inst}.`, poolPrefix: `${scope.namePrefix}${inst}.`,
        file: mod.file, dir: mod.dir,
      });
    } catch (err) { if (err instanceof QewError && !err.line) throw new QewError(n.line, err.detail, scope.file); throw err; }
    for (const [name, items] of Object.entries(mod.doc.pools)) ctx.pools[inner.poolPrefix + name] = items;
    for (const [name, t] of Object.entries(mod.doc.tracks)) ctx.tracks[inner.trackPrefix + name] = t;
    registerVars(ctx, inner);
    const wrapped = wrap(expandNodes(ctx, mod.doc.nodes, inner, scope.file), n.line, scope.file);
    wrapped.component = { name: scope.namePrefix + inst, module: n.module, file: mod.file,
      ownerFile: scope.file, line: n.line, trackPrefix: inner.trackPrefix, variablePrefix: inner.varPrefix,
      params: Object.fromEntries([...overrides].map(([key, v]) => [key, v.value])) };
    return wrapped;
  } finally { ctx.depth--; }
}

// --- Clips -----------------------------------------------------------------------------------------------------
function valueToken(value, type, quoteAlways, line, file, what) {
  if (value !== null && typeof value === 'object') E(line, `${what} is ${type}; clip options take a single value`, file);
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return String(value);
  if (!quoteAlways && (type === 'time' || (typeof value === 'string' && /^[\w.%#-]+$/.test(value)))) return value;
  return JSON.stringify(String(value ?? ''));
}

function finalizeClip(ctx, n, scope) {
  const file = scope.file ?? undefined;
  let bind = null;
  if (n.lazy) {
    const parts = n.parts.map((p, pi) => ({
      line: p.line,
      words: p.words.map((tok, wi) => {
        const content = n.op === 'text' && pi === 0 && wi === 1;
        const r = REF_TOKEN.exec(tok);
        if (r) {
          const hit = lookup(ctx, scope, r[1], p.line, file);
          if (!hit) E(p.line, `undefined reference '$${r[1]}'`, file);
          if (hit.kind === 'var') {
            if (!content) E(p.line, `'$${r[1]}' is a runtime variable; only text content can bind to one`, file);
            checkTextable(hit.entry.value, hit.rest, r[1], p.line, file);
            bind = [{ var: hit.name, ...(hit.rest.length ? { path: hit.rest } : {}) }];
            return JSON.stringify(boundText(bind, name => ctx.vars.get(name)?.value));
          }
          return valueToken(hit.value, hit.type, content, p.line, file, `'$${r[1]}'`);
        }
        if (tok.startsWith('"') && /\$\{/.test(tok)) {
          let s;
          try { s = JSON.parse(tok); } catch { E(p.line, `invalid or unterminated string ${tok}`, file); }
          const segs = interpolate(ctx, scope, s, p.line, file);
          if (segs.some(x => typeof x !== 'string')) {
            if (!content) E(p.line, 'runtime variables can only be used in text content', file);
            bind = segs;
            return JSON.stringify(boundText(segs, name => ctx.vars.get(name)?.value));
          }
          return JSON.stringify(segs.join(''));
        }
        return tok;
      }),
    }));
    let rebuilt;
    try { rebuilt = buildClip(parts); } catch (err) { if (err instanceof QewError && !err.file && file) throw new QewError(err.line, err.detail, file); throw err; }
    const keep = { parts: n.parts, file: n.file, ...(n.animations ? { animations: n.animations } : {}) };
    for (const k of Object.keys(n)) delete n[k];
    Object.assign(n, rebuilt, keep);
  }
  if (n.animations) n.animations = n.animations.map(animation => {
    if (!animation.frames.length) E(animation.line, 'an animation needs at least one keyframe', file);
    if (animation.property === 'position' && n.scroll != null) E(animation.line, 'scroll and animated position cannot be combined', file);
    const keyframes = animation.frames.map(frame => {
      const words = frame.words.map(token => {
        const ref = REF_TOKEN.exec(token);
        if (!ref) return token;
        const hit = lookup(ctx, scope, ref[1], frame.line, file);
        if (!hit) E(frame.line, `undefined reference '${ref[1]}'`, file);
        if (hit.kind === 'var') E(frame.line, 'animation keyframes need compile-time values, not runtime variables', file);
        if (hit.value === null || !['number', 'string'].includes(typeof hit.value)) E(frame.line, 'keyframes need scalar numbers, percentages, times or easing names', file);
        return typeof hit.value === 'number' ? decimalLiteral(hit.value) : hit.value;
      });
      try { return parseKeyframe(animation.property, words, frame.line); }
      catch (err) { if (err instanceof QewError) throw new QewError(err.line, err.detail, file); throw err; }
    });
    return { property: animation.property, line: animation.line, keyframes };
  });
  delete n.lazy;
  if (bind) n.bind = bind;
  if (scope.namePrefix && n.name) n.name = scope.namePrefix + n.name;
  n.track = `${scope.trackPrefix}${n.track ?? DEFAULT_TRACK[n.op]}`;
  if (n.choose && scope.pools.has(n.source)) n.source = scope.poolPrefix + n.source;
  if (!n.choose && n.op !== 'text' && n.source && scope.dir) n.source = joinPath(scope.dir, n.source);
}
return { typeOf, joinPath, link };
})();

// --- core/compiler.js
const { hash, pick, kindOf, compile } = (() => {
// Qew Core, stage 1: AST -> flat, time-resolved event list (repeats expanded, references resolved,
// pool choices made). Stage 2 (timeline.js) turns events into the normalized timeline.




function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function pick(items, seed, identity) {
  if (!items?.length) throw new Error('Empty or missing pool');
  return items[hash(`${seed}:${identity}`) % items.length];
}

/** Media type of a clip event: video | audio | image | text (the op name). */
const kindOf = e => e.op;

function compile(source, { seed = 'demo', horizon = source.duration, params } = {}) {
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
return { hash, pick, kindOf, compile };
})();

// --- core/timeline.js
const { TIMELINE_FORMAT, TIMELINE_VERSION, seedFor, buildTimeline, compileTimeline } = (() => {
// Qew Core, stage 2: events -> the normalized, renderer-independent timeline (see SPEC.md §5).
// Resolves clip lifetimes (explicit duration, replacement on a track, crossfade overlap, stop),
// transitions, track layering and fade automation. Output is plain JSON.


const TIMELINE_FORMAT = 'qew-timeline';
const TIMELINE_VERSION = '0.5';
const EPS = 1e-9;

const DEFAULTS = {
  audio: { volume: 1, loop: false, from: 0, rate: 1, pan: 0, curve: 'linear' },
  video: { volume: 1, loop: false, from: 0, rate: 1, curve: 'linear', opacity: 1, fit: 'cover', position: 'center', width: null, height: null },
  image: { opacity: 1, fit: 'contain', position: 'center', width: null, height: null },
  text: { opacity: 1, size: 48, color: '#ffffff', position: 'center', font: null, weight: 700, italic: false, outline: null },
};

/** Resolve the pool-selection seed. `opts.seed` wins; `seed daily` uses the (injectable) date. */
function seedFor(doc, { seed, date = new Date() } = {}) {
  if (seed != null) return String(seed);
  return doc.seed === 'daily' ? date.toISOString().slice(0, 10) : doc.seed === 'fixed' ? 'fixed' : 'local-session';
}

function buildTimeline(events, source) {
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
function compileTimeline(sourceOrDoc, opts = {}) {
  const doc = typeof sourceOrDoc === 'string' ? parse(sourceOrDoc) : sourceOrDoc;
  const events = compile(doc, { seed: seedFor(doc, opts), horizon: opts.horizon ?? doc.duration, params: opts.params });
  return buildTimeline(events, doc);
}
return { TIMELINE_FORMAT, TIMELINE_VERSION, seedFor, buildTimeline, compileTimeline };
})();

// --- loader/loader.js
const { loadDocument, compileProject, fetchReader } = (() => {
// Qew loader layer: finds, reads and parses the files an entry file includes. The core stays pure and synchronous;
// everything that touches a file system or the network lives behind the `read` function you pass in.
//
//   const doc = await loadDocument('main.qew', { read: rel => text })   // rel = path relative to the entry file's folder
//   const timeline = compileTimeline(doc, { params })                   // core, synchronous
//
// Every parsed document carries `file` (path relative to the entry's folder, posix; null for the entry itself) and
// `dir` (its folder), which the linker uses to resolve media relative to the file that names it and to label errors.

const dirOf = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';

/**
 * @param entry  the entry file's name (e.g. 'main.qew') or { name, text } when you already have its text
 * @param read   async (relativePath) => string. Resolves against the entry's folder; throws on missing/forbidden.
 * @param canonical optional async (relativePath) => string identity (e.g. realpath) so two spellings of one file are one file
 * @returns {Promise<{ doc, files: string[] }>}  `doc` is the parsed entry with every include's `.module` attached
 */
async function loadDocument(entry, { read, canonical = async p => new URL(p, 'https://qew.invalid/').href } = {}) {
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
async function compileProject(entry, { read, canonical, ...opts } = {}) {
  const { doc, files } = await loadDocument(entry, { read, canonical });
  const timeline = compileTimeline(doc, opts);
  return { timeline, files, doc };
}

/** A `read` for browsers: fetches `rel` relative to `base` and refuses other origins. */
function fetchReader(base, fetchImpl = globalThis.fetch) {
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
return { loadDocument, compileProject, fetchReader };
})();

// --- runtime/mixer.js
const { WebAudioMixer } = (() => {
// Qew Web Runtime: Web Audio mixer for `audio` clips. Decodes each file once and plays it with
// AudioBufferSourceNodes on the audio clock: sample-accurate looping and in-points, smooth gain, stereo pan.
// The timeline clock stays authoritative (see QewPlayer); the mixer restarts a source if it drifts more than `tolerance`.
// Video soundtracks stay on their <video> elements. Depends on core's mediaPosition and the Web Audio API only.

class WebAudioMixer {
  /**
   * @param {object} opts
   * @param {(src:string)=>string} opts.resolve  maps a clip's source to a fetchable URL
   * @param {number} [opts.tolerance=0.05]       seconds of drift before a source is restarted
   * @param {AudioContext} [opts.context]
   */
  constructor({ resolve, tolerance = 0.05, context } = {}) {
    const Ctx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!context && !Ctx) throw new Error('Web Audio is not available');
    this.ctx = context ?? new Ctx();
    this.resolve = resolve; this.tolerance = tolerance;
    this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination);
    this.buffers = new Map(); // url -> { state: 'loading'|'ready'|'failed', buffer, promise }
    this.voices = new Map();  // clip id -> playing voice
    this.onerror = null;
  }

  get running() { return this.ctx.state === 'running'; }
  resume() { return this.ctx.resume?.().catch(() => {}); }

  /** 'ready' | 'loading' | 'failed' for the clip's file, starting the download/decode if needed. */
  state(clip) {
    const url = this.resolve(clip.source);
    let b = this.buffers.get(url);
    if (!b) {
      b = { state: 'loading', buffer: null };
      b.promise = fetch(url)
        .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); })
        .then(data => this.ctx.decodeAudioData(data))
        .then(buf => { b.buffer = buf; b.state = 'ready'; }, err => { b.state = 'failed'; this.onerror?.(clip, err); });
      this.buffers.set(url, b);
    }
    return b.state;
  }
  /** Give up on files that are still loading (they fall back to <audio> elements). */
  failLoading() { for (const b of this.buffers.values()) if (b.state === 'loading') b.state = 'failed'; }

  _stop(voice) {
    try { voice.source.stop(); } catch { /* not started */ }
    voice.source.disconnect(); voice.gain.disconnect(); voice.pan?.disconnect();
  }
  stopAll() { for (const v of this.voices.values()) this._stop(v); this.voices.clear(); }

  /**
   * Bring the sounding voices in line with `layers` (the audio layers from evaluate()).
   * @param {object[]} layers  audio layers; each must be state(clip) === 'ready'
   * @param {{playing:boolean, volume:number, muted:boolean}} s
   */
  update(layers, { playing, volume, muted }) {
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(muted ? 0 : volume, t, 0.01);
    const alive = new Set();
    for (const layer of layers) {
      alive.add(layer.id);
      const b = this.buffers.get(this.resolve(layer.source));
      if (b?.state !== 'ready') continue;
      const buf = b.buffer, p = layer.props;
      const { position, finished } = mediaPosition(p, layer.localTime, buf.duration);
      let v = this.voices.get(layer.id);
      if (v && playing && !finished) { // drift check against where the voice actually is
        const at = this._voicePosition(v, t, buf.duration, p);
        let diff = Math.abs(at - position);
        if (p.loop) { const span = buf.duration - p.from; if (span > 0) diff = Math.min(diff, span - diff); }
        if (diff > this.tolerance) { this._stop(v); this.voices.delete(layer.id); v = null; }
      }
      if (!playing || finished) { if (v) { this._stop(v); this.voices.delete(layer.id); } continue; }
      if (!v) {
        const source = this.ctx.createBufferSource(); source.buffer = buf;
        source.playbackRate.value = p.rate;
        if (p.loop) { source.loop = true; source.loopStart = p.from; source.loopEnd = buf.duration; }
        const gain = this.ctx.createGain(); gain.gain.value = layer.volume;
        let pan = null;
        if (this.ctx.createStereoPanner) { pan = this.ctx.createStereoPanner(); pan.pan.value = p.pan; source.connect(pan).connect(gain); } else source.connect(gain);
        gain.connect(this.master);
        source.start(t, position);
        v = { source, gain, pan, startCtx: t, startPos: position };
        this.voices.set(layer.id, v);
      }
      v.gain.gain.setTargetAtTime(layer.volume, t, 0.01);
    }
    for (const [id, v] of this.voices) if (!alive.has(id)) { this._stop(v); this.voices.delete(id); }
  }

  _voicePosition(v, t, dur, p) {
    const raw = v.startPos + (t - v.startCtx) * p.rate;
    if (p.loop) { const span = dur - p.from; return span > 0 ? p.from + ((raw - p.from) % span) : raw; }
    return Math.min(raw, dur);
  }

  destroy() { this.stopAll(); this.master.disconnect(); if (this.ctx.state !== 'closed') this.ctx.close?.().catch(() => {}); }
}
return { WebAudioMixer };
})();

// --- runtime/layout.js
const { ANCHORS, TEXT_DEFAULTS, TEXT, boxSpec, textSpec, wrapPlan, scrollX, textBaseCss, transformPivot } = (() => {
// Qew Web Runtime: layout shared by every way of drawing a clip. Pure functions of a Timeline IR clip and the
// composition size, in composition pixels; no DOM, no canvas. The live DOM player (player.js) turns the spec
// into CSS, and the canvas painter (painter.js, used for file renders and thumbnails) turns the same spec into
// rectangles and text runs, so both put the same thing in the same place.


const ANCHORS = POSITION_ANCHORS;
const TEXT_DEFAULTS = { size: 48, color: '#ffffff', weight: 700 };
const TEXT = { lineHeight: 1.1, maxWidth: 0.9, fallback: 'system-ui, sans-serif', shadow: { x: 0, y: 2, blur: 14, color: 'rgba(0,0,0,.55)' } };
const MARGIN = 0.03; // of the shorter side: where an edge anchor (0% or 100%) sits relative to the frame edge

/**
 * Where and how big a visual clip is.
 *  - full-frame (video/image with no width/height): { full: true, rect, fit, objectPosition: [x%, y%] | null }
 *  - otherwise: { full: false, anchor: {x, y} px, origin: [x%, y%] (the point of the box that sits on the anchor),
 *                 width, height (px, null = automatic), fit, align }
 */
function boxSpec(clip, { width: W, height: H }, position = null) {
  const p = clip.props;
  const named = typeof p.position === 'string';
  const [ax, ay, align] = named ? ANCHORS[p.position] : [p.position.x, p.position.y, 'center'];
  if (clip.type !== 'text' && p.width == null && p.height == null) {
    return { full: true, rect: { x: position ? W * position.x / 100 - W / 2 : 0, y: position ? H * position.y / 100 - H / 2 : 0, w: W, h: H }, fit: p.fit, objectPosition: named ? [ax, ay] : null };
  }
  const m = Math.round(Math.min(W, H) * MARGIN);
  const inset = (pct, edge, size) => pct === 0 ? edge : pct === 100 ? size - edge : size * pct / 100;
  const dim = (v, size) => v == null ? null : /%$/.test(v) ? size * parseFloat(v) / 100 : Number(v);
  return {
    full: false, anchor: position ? { x: W * position.x / 100, y: H * position.y / 100 } : { x: inset(ax, m, W), y: inset(ay, m, H) }, origin: [ax, ay], align,
    width: dim(p.width, W), height: dim(p.height, H), fit: p.fit,
  };
}

/** Font and paint settings of a text clip. */
function textSpec(clip, { width: W }) {
  const p = clip.props;
  const [, , alignNamed] = typeof p.position === 'string' ? ANCHORS[p.position] : [0, 0, 'center'];
  return {
    size: p.size, color: p.color, align: p.scroll ? 'left' : alignNamed, scroll: p.scroll ?? null, weight: p.weight ?? 700, italic: !!p.italic,
    family: p.font ? `${JSON.stringify(p.font)}, ${TEXT.fallback}` : TEXT.fallback,
    outline: p.outline ?? null, shadow: p.outline ? null : TEXT.shadow,
    lineHeight: TEXT.lineHeight, maxWidth: p.scroll ? Infinity : W * TEXT.maxWidth,
  };
}

/**
 * Greedy line breaking like CSS `white-space: pre-wrap`: explicit newlines are kept, lines break after spaces, a word
 * longer than the line stays whole. `measure(str)` returns a width. The box is as wide as the longest unwrapped
 * paragraph up to `maxWidth`, like `width: max-content; max-width: ...`.
 */
function wrapPlan(text, maxWidth, measure) {
  const lines = []; let natural = 0;
  for (const para of String(text).split('\n')) {
    natural = Math.max(natural, measure(para.trimEnd()));
    let line = '';
    for (const tok of para.match(/\S+\s*|\s+/g) ?? ['']) {
      if (line && measure((line + tok).trimEnd()) > maxWidth) { lines.push(line.trimEnd()); line = tok; } else line += tok;
    }
    lines.push(line.trimEnd());
  }
  return { lines, width: Math.min(natural, maxWidth) };
}

/** Left edge of a scrolling text clip `t` seconds after it appears: it enters at the right edge of the frame and moves left. */
const scrollX = (pxPerSecond, { width: W }, t) => W - pxPerSecond * t;

/** Zero-specificity defaults for text clips that carry a class, so the stylesheet's own rules always win over them. */
const textBaseCss = () => `:where(.qew-text){font-size:${TEXT_DEFAULTS.size}px;color:${TEXT_DEFAULTS.color};font-weight:${TEXT_DEFAULTS.weight};font-style:normal;font-family:${TEXT.fallback};text-shadow:${TEXT.shadow.x}px ${TEXT.shadow.y}px ${TEXT.shadow.blur}px ${TEXT.shadow.color}}`;

/** Anchor used by both renderers for scale and rotation. Position animation never changes the box origin. */
function transformPivot(spec, clip, composition, localTime) {
  if (spec.full) return { x: spec.rect.x + spec.rect.w / 2, y: spec.rect.y + spec.rect.h / 2 };
  return { x: clip.props.scroll ? scrollX(clip.props.scroll, composition, localTime) : spec.anchor.x, y: spec.anchor.y };
}
return { ANCHORS, TEXT_DEFAULTS, TEXT, boxSpec, textSpec, wrapPlan, scrollX, textBaseCss, transformPivot };
})();

// --- runtime/player.js
const { resolveMediaUrl, QewPlayer } = (() => {
// Qew Web Runtime: plays a normalized Qew timeline with plain HTML5 elements.
// Depends only on Qew Core's evaluator and the DOM. All timeline decisions come from evaluate(); this
// file only maps that state onto <video>/<audio>/<img>/<div> elements and keeps media in sync.





/** Clip source -> URL: an `assets` entry (full path, then file name) wins, otherwise the path resolves against baseUrl. */
function resolveMediaUrl(src, { assets, baseUrl, baseURI } = {}) {
  if (assets) {
    const base = src.split('/').pop();
    if (assets[src]) return assets[src];
    if (assets[base]) return assets[base];
  }
  if (/^\s*javascript:/i.test(src)) return '';
  try { return new URL(src, baseUrl ?? baseURI ?? undefined).href; } catch { return src; }
}

class QewPlayer {
  /**
   * @param {HTMLElement} container  element to render into
   * @param {object} timeline        output of compileTimeline()
   * @param {object} [opts]
   * @param {string} [opts.baseUrl]  base for relative media paths (default: the page)
   * @param {Object<string,string>} [opts.assets] map of file name or path -> URL (e.g. blob: URLs of local files)
   * @param {number} [opts.lookahead=3]  seconds before a clip starts at which its media is preloaded
   * @param {number} [opts.driftTolerance=0.3] seconds of media/timeline drift tolerated while playing
   * @param {boolean} [opts.audio=true] false = never create audio elements (offline rendering)
   * @param {boolean} [opts.webAudio=false] play `audio` clips through the Web Audio mixer (sample-accurate loops, in-points, pan)
   * @param {number} [opts.stallTimeout=8] seconds to wait for stalled media before giving up on it and playing on
   * @param {function} [opts.now] clock in ms (default performance.now)
   * @param {function|null} [opts.raf] frame scheduler; null = manual, call update() yourself
   */
  constructor(container, timeline, opts = {}) {
    this.container = container;
    this.opts = { lookahead: 3, driftTolerance: 0.3, stallTimeout: 8, webAudio: false, audio: true, now: () => performance.now(), raf: globalThis.requestAnimationFrame?.bind(globalThis) ?? null, caf: globalThis.cancelAnimationFrame?.bind(globalThis), ...opts };
    this.doc = container.ownerDocument;
    this.listeners = {};
    this.entries = new Map();
    this.time = 0; this.playing = false; this.ended = false; this.volume = 1; this.muted = false;
    this._wall = 0; this._base = 0; this._frame = 0; this._lastTop = -1;
    this.stalled = false; this._stallSince = 0; this._waiting = false;
    this._build();
    this.mixer = null;
    if (this.opts.webAudio && (globalThis.AudioContext || globalThis.webkitAudioContext)) {
      try {
        this.mixer = new WebAudioMixer({ resolve: src => this._url(src) });
        this.mixer.onerror = (clip, err) => this.emit('mediaerror', { clip: clip.id, line: clip.line, source: clip.source, url: this._url(clip.source), error: String(err?.message ?? err) });
      } catch { this.mixer = null; }
    }
    this.load(timeline);
  }

  // --- public API -----------------------------------------------------------------------------
  get duration() { return this.timeline.composition.duration; }
  get currentTime() { return this.time; }
  on(type, fn) { (this.listeners[type] ??= new Set()).add(fn); return () => this.listeners[type].delete(fn); }
  emit(type, detail) { for (const fn of this.listeners[type] ?? []) fn(detail); }

  load(timeline) {
    this._disposeAll();
    this.mixer?.stopAll();
    this.timeline = timeline;
    this._variables = Object.create(null);
    this.order = new Map(timeline.clips.map((c, i) => [c.id, i]));
    const { width, height } = timeline.composition;
    this.stage.style.width = `${width}px`; this.stage.style.height = `${height}px`;
    this.viewport.style.aspectRatio = `${width} / ${height}`;
    this.time = Math.min(this.time, this.duration); this.ended = false;
    this._loadCss(timeline.composition.css ?? []);
    this.layout();
    this._render();
  }

  /** Change a declared variable without changing the clock, media or compiled timeline. */
  set(name, value) {
    const next = checkedVariableValue(this.timeline, name, value), previous = this.get(name);
    this._variables[name] = next;
    this._render();
    this.emit('variablechange', { name, value: copyVariableValue(next), previous });
    return this;
  }
  get(name) {
    const declaration = variableDeclaration(this.timeline, name);
    return copyVariableValue(Object.hasOwn(this._variables, name) ? this._variables[name] : declaration.value);
  }
  get variables() { return Object.fromEntries(Object.keys(this.timeline.variables ?? {}).map(name => [name, this.get(name)])); }

  async play() {
    if (this.playing) return;
    if (this.time >= this.duration) this.time = 0;
    this.ended = false; this.playing = true;
    this._wall = this.opts.now(); this._base = this.time;
    if (this.mixer) { await this.mixer.resume(); if (!this.mixer.running) this.emit('autoplayblocked', { error: new Error('AudioContext is suspended') }); this._wall = this.opts.now(); this._base = this.time; }
    this._render();
    this.emit('play', { time: this.time });
    this._schedule();
  }

  pause() {
    if (!this.playing) return;
    this.update(); // capture the exact time first
    this.playing = false; this.stalled = false; this._waiting = false;
    this._cancel();
    this._render();
    this.emit('pause', { time: this.time });
  }

  /** Jump to t. Reproduces the exact state of the timeline at t, playing or paused. */
  seek(t) {
    this.time = clamp(+t || 0, 0, this.duration);
    this.ended = false;
    this._wall = this.opts.now(); this._base = this.time;
    this._render(true);
    this.emit('seeked', { time: this.time });
    this.emit('timeupdate', { time: this.time });
  }

  /**
   * Offline rendering: draw exactly the frame at time t and resolve once every visible media element has
   * actually reached its position (videos seeked, images decoded). Audio is not played. Rejects if media
   * does not become ready within `timeout` ms. Safe to call repeatedly with any times, in any order.
   * `paint: false` skips waiting for the browser to paint (use it when drawing the frame yourself, e.g. from a hidden tab).
   */
  async renderAt(t, { timeout = 15000, paint = true } = {}) {
    if (this.playing) this.pause();
    this.opts.audio = false;
    if (this._cssReady) await Promise.race([this._cssReady, new Promise(r => setTimeout(r, Math.min(timeout, 5000)))]); // stylesheets decide text metrics
    this.layout();
    this.time = clamp(+t || 0, 0, this.duration); this.ended = false;
    const deadline = Date.now() + timeout;
    for (;;) {
      this._render(true);
      if (this._frameReady()) break;
      if (Date.now() > deadline) throw new Error(`media was not ready at ${this.time}s`);
      await new Promise(r => setTimeout(r, 8));
    }
    if (!paint) return; // caller draws from the media elements itself (canvas painter): no need to wait for the DOM to paint
    const frame = () => new Promise(r => (this.opts.raf ?? (f => setTimeout(f, 16)))(() => r()));
    await frame(); await frame(); // let the browser paint
  }

  /** The <video>/<img> element showing a visible layer (by layer id), or null. Used by the canvas painter. */
  mediaElement(layerId) { const e = this.entries.get(layerId); return e && e.mounted && e.clip.type !== 'text' && e.clip.type !== 'audio' ? e.el : null; }

  _frameReady() {
    for (const layer of evaluate(this.timeline, this.time, { variables: this._variables }).layers) {
      const e = this.entries.get(layer.id);
      if (!e || e.failed || e.gaveUp || layer.type === 'audio') continue;
      const m = e.media;
      if (m) {
        if (!(m.readyState >= 2) || m.seeking) return false;
        const { position } = mediaPosition(layer.props, layer.localTime, m.duration);
        if (Math.abs(m.currentTime - position) > 0.05) return false;
      } else if (layer.type === 'image' && e.el.complete === false) return false;
    }
    return true;
  }

  setVolume(v) { this.volume = clamp(v, 0, 1); this._render(); }
  setMuted(m) { this.muted = !!m; this._render(); }

  /** Advance the clock (when playing) and draw. Called by the frame loop; call manually if raf is null. */
  update() {
    const now = this.opts.now();
    if (this.playing) {
      // While media is buffering the clock holds; it resumes (from the same time) once data arrives.
      if (this.stalled) { this._wall = now; this._base = this.time; }
      else this.time = Math.min(this.duration, this._base + (now - this._wall) / 1000);
    }
    this._render();
    if (this.playing) {
      if (this._waiting !== this.stalled) {
        this.stalled = this._waiting; this._wall = now; this._base = this.time; this._stallSince = now;
        this.emit(this.stalled ? 'stalled' : 'resumed', { time: this.time });
      } else if (this.stalled && now - this._stallSince > this.opts.stallTimeout * 1000) {
        this.mixer?.failLoading();
        for (const e of this.entries.values()) if (e.mounted && e.media && !(e.media.readyState >= 3)) e.gaveUp = true; // stop waiting for it
      }
      this.emit('timeupdate', { time: this.time });
      if (this.time >= this.duration) {
        this.playing = false; this.ended = true; this._cancel();
        this.emit('ended', { time: this.time });
      }
    }
  }

  destroy() {
    this._cancel(); this.playing = false;
    this._disposeAll();
    this.mixer?.destroy();
    this.ro?.disconnect();
    this.viewport.remove();
  }

  /** Fit the fixed-size composition stage to the container width. */
  layout() {
    const w = this.viewport.clientWidth;
    if (w) this.stage.style.transform = `scale(${w / this.timeline.composition.width})`;
  }

  // --- internals ------------------------------------------------------------------------------
  _build() {
    const d = this.doc;
    this.viewport = d.createElement('div');
    Object.assign(this.viewport.style, { position: 'relative', width: '100%', overflow: 'hidden', background: '#000' });
    this.stage = d.createElement('div');
    Object.assign(this.stage.style, { position: 'absolute', left: '0', top: '0', transformOrigin: '0 0' });
    this.viewport.append(this.stage);
    this.base = d.createElement('style'); this.base.textContent = textBaseCss(); this.viewport.append(this.base);
    this.container.append(this.viewport);
    if (typeof ResizeObserver !== 'undefined') { this.ro = new ResizeObserver(() => this.layout()); this.ro.observe(this.viewport); }
  }
  /** The script's `css "file.css"` lines: one <link> each, inside the player so it also works in a shadow root. */
  _loadCss(list) {
    for (const l of this.cssLinks ?? []) l.remove?.();
    this.cssLinks = []; this._cssReady = null;
    const waits = list.map(({ path }) => {
      const link = this.doc.createElement('link');
      link.rel = 'stylesheet'; link.href = this._url(path);
      this.cssLinks.push(link);
      const done = new Promise(r => { link.addEventListener?.('load', r); link.addEventListener?.('error', () => { this.emit('mediaerror', { source: path, url: link.href, kind: 'css' }); r(); }); });
      this.viewport.append(link);
      return typeof link.addEventListener === 'function' ? done : null;
    }).filter(Boolean);
    if (waits.length) this._cssReady = Promise.all(waits);
  }
  _schedule() { if (this.opts.raf) this._frame = this.opts.raf(() => { this.update(); if (this.playing) this._schedule(); }); }
  _cancel() { if (this._frame && this.opts.caf) this.opts.caf(this._frame); this._frame = 0; }

  _url(src) { return resolveMediaUrl(src, { assets: this.opts.assets, baseUrl: this.opts.baseUrl, baseURI: this.doc.baseURI }); }

  _create(clip) {
    const d = this.doc, p = clip.props, type = clip.type;
    let el, media = null;
    const entry = { clip, el: null, media: null };
    if (type === 'video' || type === 'audio') {
      el = d.createElement(type);
      el.preload = 'auto'; el.loop = !!p.loop; el.playsInline = true;
      el.src = this._url(clip.source);
      el.addEventListener?.('error', () => {
        // Chrome reports a network-class error ("demuxer seek failed") when a seek lands on a file served without range support
        // (GitHub Pages, simple static servers), even though the file is fine. Reload the element (twice at most) before calling it a failure;
        // a missing or undecodable file is a different error code and is reported straight away.
        if (el.error?.code === 2 && (entry.retries = (entry.retries ?? 0) + 1) <= 2) { try { el.load(); } catch { /* element already gone */ } return; }
        entry.failed = true; this.emit('mediaerror', { clip: clip.id, line: clip.line, source: clip.source, url: el.src });
      });
      media = el;
    } else if (type === 'image') {
      el = d.createElement('img'); el.src = this._url(clip.source); el.draggable = false;
      el.addEventListener?.('error', () => { entry.failed = true; this.emit('mediaerror', { clip: clip.id, line: clip.line, source: clip.source, url: el.src }); });
    } else {
      el = d.createElement('div');
      el.textContent = clip.text;
    }
    if (clip.class) el.className = `${type === 'text' ? 'qew-text ' : ''}${clip.class}`;
    if (type !== 'audio') this._style(el, clip);
    entry.el = el; entry.media = media;
    return entry;
  }

  _style(el, clip, motion = {}, localTime = 0) {
    const s = el.style, spec = boxSpec(clip, this.timeline.composition, motion.position);
    s.position = 'absolute'; s.pointerEvents = 'none'; s.margin = '0';
    if (spec.full) {
      Object.assign(s, { left: `${spec.rect.x}px`, top: `${spec.rect.y}px`, width: '100%', height: '100%', objectFit: spec.fit });
      s.transformOrigin = '50% 50%'; s.transform = `rotate(${motion.rotation ?? clip.props.rotation ?? 0}deg) scale(${motion.scale ?? clip.props.scale ?? 1})`;
      if (spec.objectPosition) s.objectPosition = `${spec.objectPosition[0]}% ${spec.objectPosition[1]}%`;
      return;
    }
    s.left = `${spec.anchor.x}px`; s.top = `${spec.anchor.y}px`;
    s.transformOrigin = `${spec.origin[0]}% ${spec.origin[1]}%`;
    const transform = `rotate(${motion.rotation ?? clip.props.rotation ?? 0}deg) scale(${motion.scale ?? clip.props.scale ?? 1})`;
    s.transform = `translate(${-spec.origin[0]}%, ${-spec.origin[1]}%) ${transform}`; // anchor the element's own matching point
    if (clip.type === 'text') {
      const t = textSpec(clip, this.timeline.composition);
      Object.assign(s, { fontSize: `${t.size}px`, color: t.color, textAlign: t.align, whiteSpace: t.scroll ? 'pre' : 'pre-wrap', width: 'max-content', maxWidth: t.scroll ? 'none' : `${t.maxWidth}px`,
        fontFamily: t.family, fontWeight: String(t.weight), fontStyle: t.italic ? 'italic' : 'normal', lineHeight: String(t.lineHeight),
        textShadow: t.shadow ? `${t.shadow.x}px ${t.shadow.y}px ${t.shadow.blur}px ${t.shadow.color}` : 'none' });
      if (t.outline) { s.webkitTextStroke = `${t.outline.width * 2}px ${t.outline.color}`; s.paintOrder = 'stroke fill'; }
      if (clip.class) { // a classed clip only pins what the script set itself; everything else comes from the class (or the zero-specificity defaults)
        for (const [prop, key] of [['fontSize', 'size'], ['color', 'color'], ['fontWeight', 'weight'], ['fontStyle', 'italic'], ['fontFamily', 'font']]) if (!clip.set.includes(key)) s[prop] = '';
        if (!clip.set.includes('outline')) s.textShadow = '';
      }
      if (t.scroll) { s.left = '0'; s.transformOrigin = `0% ${spec.origin[1]}%`; s.transform = `translate(${scrollX(t.scroll, this.timeline.composition, localTime)}px, ${-spec.origin[1]}%) ${transform}`; }
    } else {
      Object.assign(s, { width: spec.width == null ? 'auto' : `${spec.width}px`, height: spec.height == null ? 'auto' : `${spec.height}px`, objectFit: spec.fit });
    }
  }

  _sync(entry, layer, strict) {
    const m = entry.media; if (!m) return;
    const clip = entry.clip, dur = m.duration, props = clip.props;
    const { position: want, finished } = mediaPosition(props, layer.localTime, dur);
    const known = Number.isFinite(dur) && dur > 0;
    if (m.playbackRate !== props.rate) m.playbackRate = props.rate;
    m.volume = this.muted ? 0 : clamp(layer.volume * this.volume, 0, 1);
    const cur = m.currentTime;
    let diff = Math.abs(cur - want);
    if (known && props.loop) { const span = dur - props.from; if (span > 0) diff = Math.min(diff, span - diff); }
    const tol = this.playing && !entry.fresh && !strict ? this.opts.driftTolerance : 0.02;
    // Seeking before the element knows its metadata is what trips that error on servers without range support, so wait for it (retried next frame).
    const ready = typeof m.readyState !== 'number' || m.readyState >= 1;
    if (diff > tol && ready) { try { m.currentTime = want; } catch { /* metadata not ready yet; retried next frame */ } }
    entry.fresh = false;
    const buffering = typeof m.readyState === 'number' && m.readyState < 3 && !entry.failed && !entry.gaveUp && !finished;
    if (this.playing && buffering) this._waiting = true;
    if (this.playing && !finished && !(this.stalled && !buffering)) {
      if (m.paused) Promise.resolve(m.play()).catch(err => this.emit('autoplayblocked', { clip: clip.id, error: err }));
    } else if (!m.paused) m.pause();
  }

  _render(strict = false) {
    const state = evaluate(this.timeline, this.time, { variables: this._variables });
    const alive = new Set();
    this._waiting = false;
    const mixed = []; let paint = 0;
    for (const layer of state.layers) {
      if (layer.type === 'audio' && !this.opts.audio) continue;
      if (this.mixer && layer.type === 'audio') {
        const st = this.mixer.state(this.timeline.clips[this.order.get(layer.id)]);
        if (st !== 'failed') { // 'loading' holds the clock like buffering media; 'failed' falls through to an <audio> element
          if (st === 'ready') mixed.push(layer); else if (this.playing) this._waiting = true;
          continue;
        }
      }
      alive.add(layer.id);
      let e = this.entries.get(layer.id);
      if (!e) { e = this._create(this.timeline.clips[this.order.get(layer.id)]); this.entries.set(layer.id, e); }
      if (!e.mounted) { e.mounted = true; e.fresh = true; if (e.clip.type !== 'audio') this.stage.append(e.el); }
      if (e.clip.type === 'text' && e.el.textContent !== layer.text) e.el.textContent = layer.text;
      if (e.clip.type !== 'audio') {
        e.el.style.opacity = String(layer.opacity);
        e.el.style.zIndex = String(paint++); // evaluate() lists layers in paint order: track layer, then start time
        if (layer.motion || e.clip.props.scroll) this._style(e.el, e.clip, layer.motion, layer.localTime);
      }
      this._sync(e, layer, strict);
    }
    this.mixer?.update(mixed, { playing: this.playing && !this.stalled, volume: this.volume, muted: this.muted });
    for (const [id, e] of this.entries) {
      if (alive.has(id)) continue;
      if (e.mounted) { e.mounted = false; if (e.media && !e.media.paused) e.media.pause(); if (e.clip.type !== 'audio') e.el.remove(); }
      if (e.clip.end <= this.time || e.clip.start > this.time + this.opts.lookahead * 4) this._dispose(id); // finished or far ahead
    }
    // preload clips about to start
    for (const c of this.timeline.clips) {
      if (c.start > this.time + this.opts.lookahead) break;
      if (c.start <= this.time || c.type === 'text' || (c.type === 'audio' && !this.opts.audio)) continue;
      if (this.mixer && c.type === 'audio') { this.mixer.state(c); continue; } // starts decoding now
      if (!this.entries.has(c.id)) this.entries.set(c.id, this._create(c));
    }
  }

  _dispose(id) {
    const e = this.entries.get(id); if (!e) return;
    if (e.media) { e.media.pause(); e.media.removeAttribute?.('src'); e.media.load?.(); }
    e.el.remove?.();
    this.entries.delete(id);
  }
  _disposeAll() { for (const id of [...this.entries.keys()]) this._dispose(id); }
}
return { resolveMediaUrl, QewPlayer };
})();

// --- studio/highlight.js
const { BLOCKS, CLIPS, TOP, OPTIONS, CONSTANTS, tokenizeLine, highlightHTML, attachHighlight } = (() => {
// Qew syntax highlighting for Studio's source editor. `tokenizeLine` is pure (and tested); `attachHighlight` layers a
// coloured <pre> underneath the transparent textarea so the textarea stays the real, accessible editor.
// The word lists mirror the parser (core/parser.js); test/highlight.test.mjs checks they stay in step, and also checks
// the VS Code grammar in editors/vscode against them.

const BLOCKS = ['at', 'every', 'after', 'with'];
const CLIPS = ['video', 'audio', 'image', 'text'];
const TOP = ['show', 'size', 'fps', 'duration', 'bpm', 'key', 'seed', 'track', 'pool', 'stop', 'fade', 'css', 'initial'];
const OPTIONS = ['on', 'as', 'duration', 'volume', 'loop', 'fade', 'crossfade', 'position', 'size', 'width', 'height', 'color',
  'opacity', 'scale', 'rotation', 'animate', 'fit', 'from', 'rate', 'pan', 'curve', 'font', 'weight', 'italic', 'outline', 'scroll', 'class'];
const CONSTANTS = ['center', 'top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right',
  'contain', 'cover', 'fill', 'linear', 'ease-in', 'ease-out', 'ease-in-out', 'equal-power', 'fixed', 'daily', 'per-airing', 'session', 'normal', 'bold'];
const MINOR = ['choose', 'layer', 'in', 'out', 'to', 'over', 'track'];

const sets = Object.fromEntries(Object.entries({ BLOCKS, CLIPS, TOP, OPTIONS, CONSTANTS, MINOR }).map(([k, v]) => [k, new Set(v)]));
const PIECE = /"(?:\\.|[^"\\])*"?|#(?=\s|$).*|\s+|[^\s"]+/g;
const NUM = /^-?(?:\d+\.?\d*|\.\d+)(?:%|px)?$/;
const UNIT = /^(?:ms|s|m|h|bars?)$/;

/** Split one source line into `{ c, s }` pieces (class and text) that concatenate back to the exact line.
 *  Classes: block, cmd, kw, opt, minor, str, comment, time, num, color, const, ref, name, err (a tab), or '' (plain). */
function tokenizeLine(line) {
  const out = [];
  let head = '', prev = '', prev2 = '';           // head = the line's first word; prev/prev2 = the two words before this one
  for (const [s] of line.matchAll(PIECE)) {
    if (/^\s/.test(s)) { out.push({ c: s.includes('\t') ? 'err' : '', s }); continue; }
    let c = '';
    if (s[0] === '"') c = 'str';
    else if (/^#(\s|$)/.test(s)) c = 'comment';
    else if (!head) c = sets.BLOCKS.has(s) ? 'block' : sets.CLIPS.has(s) ? 'cmd' : sets.TOP.has(s) ? 'kw' : s === 'animate' ? 'opt' : '';
    if (!c && !(head === '' && sets.BLOCKS.has(s))) {
      if (/^#[0-9a-f]{3,8}$/i.test(s)) c = 'color';
      else if (UNIT.test(s) && NUM.test(prev)) { c = 'time'; const n = out.findLast(t => t.s.trim()); if (n?.c === 'num') n.c = 'time'; }   // `4 bars`
      else if (isTime(s.replace(/^-/, ''))) c = 'time';
      else if (NUM.test(s) || /^\d+x\d+$/.test(s)) c = 'num';
      else if (/^[A-Za-z_]\w*\.(?:start|end)$/.test(s)) c = 'ref';
      else if (sets.OPTIONS.has(s) && head) c = 'opt';
      else if (sets.MINOR.has(s)) c = 'minor';
      else if (sets.CONSTANTS.has(s)) c = 'const';
      else if (prev === 'as' || (prev === 'track' && (prev2 === 'on' || head === 'track')) || (head && prev === head && ['after', 'with', 'fade', 'pool'].includes(head))) c = 'name';
    }
    if (c !== 'comment') { if (!head) head = s; prev2 = prev; prev = s; }
    out.push({ c, s });
  }
  return out;
}

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** HTML for the whole source: one <span class="t-…"> per coloured piece. */
function highlightHTML(text) {
  return text.split('\n').map(l => tokenizeLine(l).map(t => t.c ? `<span class="t-${t.c}">${esc(t.s)}</span>` : esc(t.s)).join('')).join('\n') + '\n';
}

/** Put a highlight layer under `ta` (the editor textarea) and keep it in step with typing, scrolling and `ta.value = …`. */
function attachHighlight(ta) {
  const wrap = document.createElement('div'), pre = document.createElement('pre'), code = document.createElement('code');
  wrap.className = 'edwrap'; pre.className = 'edhl'; pre.setAttribute('aria-hidden', 'true');
  pre.append(code);
  ta.replaceWith(wrap); wrap.append(pre, ta);
  ta.setAttribute('wrap', 'off');
  const render = () => { code.innerHTML = highlightHTML(ta.value); scroll(); };
  const scroll = () => { code.style.transform = `translate(${-ta.scrollLeft}px,${-ta.scrollTop}px)`; };
  const native = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  Object.defineProperty(ta, 'value', { configurable: true, get() { return native.get.call(this); }, set(v) { native.set.call(this, v); render(); } });
  ta.addEventListener('input', render);
  ta.addEventListener('scroll', scroll);
  render();
  return render;
}
return { BLOCKS, CLIPS, TOP, OPTIONS, CONSTANTS, tokenizeLine, highlightHTML, attachHighlight };
})();

// --- playground/share.js
const { MAX_FRAGMENT, MAX_SOURCE, encodeSource, decodeSource, buildFragment, parseFragment, HANDOFF_KEY, putHandoff, takeHandoff, externalMedia } = (() => {
// Qew Playground: sharing and hand-off helpers. Pure functions (no DOM), so they are unit-tested in Node.
//
// A composition travels in a URL *fragment* (`#qew=...`), which a static host never sees and no backend is needed:
//   qew=z.<base64url of deflate-raw(utf-8 source)>   (browsers with CompressionStream)
//   qew=u.<base64url of utf-8 source>                (fallback)
// Decoded source is untrusted text: it is only ever handed to the Qew parser or shown with textContent.
const MAX_FRAGMENT = 7000;      // longest encoded payload we put in a link (about 12 KB of typical Qew source)
const MAX_SOURCE = 256 * 1024;  // refuse to decode anything bigger than this (also guards against decompression bombs)

const toB64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const fromB64 = s => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };

async function pipe(bytes, stream, limit = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader(), chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { reader.cancel(); throw new Error('Shared source is too large'); }
    chunks.push(value);
  }
  const out = new Uint8Array(size); let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** Source text -> compact URL-safe string. */
async function encodeSource(text) {
  const raw = new TextEncoder().encode(text);
  if (typeof CompressionStream === 'function') {
    try { return 'z.' + toB64(await pipe(raw, new CompressionStream('deflate-raw'))); } catch { /* fall through */ }
  }
  return 'u.' + toB64(raw);
}

/** Inverse of encodeSource. Throws on malformed or oversized input. */
async function decodeSource(enc) {
  const m = /^([zu])\.([\w-]*)$/.exec(String(enc ?? ''));
  if (!m) throw new Error('Not a Qew share link');
  if (m[2].length > MAX_SOURCE * 2) throw new Error('Shared source is too large');
  let bytes = fromB64(m[2]);
  if (m[1] === 'z') {
    if (typeof DecompressionStream !== 'function') throw new Error('This browser cannot open compressed share links');
    bytes = await pipe(bytes, new DecompressionStream('deflate-raw'), MAX_SOURCE);
  }
  if (bytes.length > MAX_SOURCE) throw new Error('Shared source is too large');
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/** Build a fragment string (without '#'): `qew=...&base=...&pg=...`. */
function buildFragment({ enc, base, pg, t }) {
  const p = new URLSearchParams();
  if (pg) p.set('pg', pg);
  p.set('qew', enc);
  if (base) p.set('base', base);
  if (t) p.set('t', String(t));
  return p.toString();
}

/** Read a location.hash. Returns { enc, base, pg, t } with null for anything absent. */
function parseFragment(hash) {
  const p = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  const t = parseFloat(p.get('t'));
  return { enc: p.get('qew') ?? p.get('cue'), base: p.get('base'), pg: p.get('pg'), t: Number.isFinite(t) ? t : null };
}

/** Hand-off between pages of the same origin (playground -> Studio) without any size limit. One-shot, expires quickly. */
const HANDOFF_KEY = 'qew-studio:handoff';
function putHandoff(storage, { source, base, title }) {
  storage.setItem(HANDOFF_KEY, JSON.stringify({ source, base, title, at: Date.now() }));
}
function takeHandoff(storage, { maxAgeMs = 120_000, now = Date.now() } = {}) {
  let raw; try { raw = storage.getItem(HANDOFF_KEY); storage.removeItem(HANDOFF_KEY); } catch { return null; }
  if (!raw) return null;
  try { const h = JSON.parse(raw); return typeof h.source === 'string' && now - h.at <= maxAgeMs ? h : null; } catch { return null; }
}

/** Media from another origin is not loaded for source that arrived through a link until the visitor allows it. */
function externalMedia(timeline, baseHref, pageOrigin) {
  const out = new Set();
  for (const c of timeline.clips) {
    if (!c.source || /^(data|blob):/i.test(c.source)) continue;
    try { if (new URL(c.source, baseHref).origin !== pageOrigin) out.add(c.source); } catch { out.add(c.source); }
  }
  return [...out];
}
return { MAX_FRAGMENT, MAX_SOURCE, encodeSource, decodeSource, buildFragment, parseFragment, HANDOFF_KEY, putHandoff, takeHandoff, externalMedia };
})();

// --- playground/experiments.js
const { applyExperiment } = (() => {
// Guided experiments: a suggested change to the *source text*. Nothing hidden changes, so the editor stays authoritative.
// Manifest shape (examples/index.json):
//   "experiments": [{ "label": "Longer title", "hint": "…what to notice…", "seek": 6,
//                     "edits": [{ "find": "duration 5s", "replace": "duration 8s", "all": false }] }]

/** Apply an experiment's edits to `source`. Never partially applies: if any `find` text is gone, the source is returned unchanged. */
function applyExperiment(source, exp) {
  let out = source;
  const missing = [];
  for (const { find, replace, all } of exp.edits ?? []) {
    if (!find || !out.includes(find)) { missing.push(find); continue; }
    out = all ? out.split(find).join(replace) : out.replace(find, () => replace);
  }
  return missing.length ? { ok: false, source, missing } : { ok: true, source: out, missing };
}
return { applyExperiment };
})();

// --- playground/diagnostics.js
const { fromError, fromWarning, where } = (() => {
// Qew Playground: turn compiler errors and warnings into positioned, human-readable diagnostics.
// The compiler reports a line; the column is a best effort (the token the message quotes, else the first word on the line).

/** @returns {{severity:'error'|'warning', line:number|null, column:number|null, endColumn:number|null, message:string}} */
function fromError(source, err) {
  const line = err?.line ?? null, message = err?.detail ?? String(err?.message ?? err);
  let column = null, endColumn = null;
  if (line) {
    const text = source.split('\n')[line - 1] ?? '';
    const quoted = /'([^']+)'/.exec(message)?.[1];
    const at = quoted ? text.indexOf(quoted) : -1;
    if (at >= 0) { column = at + 1; endColumn = at + quoted.length + 1; }
    else { const first = text.search(/\S/); column = first < 0 ? 1 : first + 1; endColumn = text.trimEnd().length + 1; }
  }
  return { severity: 'error', line, column, endColumn, message };
}

function fromWarning(w) { return { severity: 'warning', line: w.line ?? null, column: null, endColumn: null, message: w.message }; }

/** `Line 7, column 5` / `Line 7` / '' */
function where(d) { return d.line ? `Line ${d.line}${d.column ? `, column ${d.column}` : ''}` : ''; }
return { fromError, fromWarning, where };
})();

// --- playground/timeline-view.js
const { TL_CSS, createTimelineView } = (() => {
// Qew Playground: compact, read-only timeline generated from a compiled Qew timeline (SPEC.md §5).
// Tracks as rows, clips as bars (start and length to scale), fades and crossfades as edge ramps, fade automation as a
// line under its clip, and a playhead you can click, drag or move with the arrow keys. Plain DOM, no dependencies.
// Full timeline *editing* belongs to Studio; this view only seeks.

const TL_CSS = `
.tlv{display:grid;grid-template-columns:92px minmax(0,1fr);font:11.5px/1 system-ui,sans-serif;color:var(--fg2,#9da9b9);user-select:none;-webkit-user-select:none}
.tlv .names{padding-top:20px}
.tlv .nm{height:24px;display:flex;align-items:center;padding:0 8px 0 2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-top:1px solid var(--edge,#313947)}
.tlv .nm small{opacity:.6;margin-left:5px}
.tlv .lanes{position:relative;touch-action:none;cursor:ew-resize;outline-offset:2px;border-radius:4px}
.tlv .ruler{position:relative;height:20px}
.tlv .tick{position:absolute;top:0;bottom:0;border-left:1px solid var(--edge,#313947);padding:3px 0 0 4px;font-size:10px;white-space:nowrap}
.tlv .lane{position:relative;height:24px;border-top:1px solid var(--edge,#313947)}
.tlv .clip{position:absolute;top:3px;bottom:3px;border-radius:4px;overflow:hidden;padding:0 5px;display:flex;align-items:center;font-size:11px;white-space:nowrap;color:#fff;min-width:2px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.16)}
.tlv .clip span{position:relative;overflow:hidden;text-overflow:ellipsis}
.tlv .clip.video{background:#35609c}.tlv .clip.audio{background:#3c7a54}.tlv .clip.image{background:#7a4b9c}.tlv .clip.text{background:#9b7424}
.tlv .clip i{position:absolute;top:0;bottom:0;pointer-events:none}
.tlv .clip i.in{left:0;background:linear-gradient(90deg,rgba(0,0,0,.6),transparent)}
.tlv .clip i.out{right:0;background:linear-gradient(270deg,rgba(0,0,0,.6),transparent)}
.tlv .clip i.x{background:repeating-linear-gradient(135deg,rgba(255,255,255,.4) 0 2px,transparent 2px 5px)}
.tlv .clip b{position:absolute;bottom:0;height:3px;background:#fff;opacity:.85;border-radius:2px;pointer-events:none}
.tlv .head{position:absolute;top:0;bottom:0;width:0;border-left:2px solid var(--accent,#e7b958);pointer-events:none;z-index:2}
.tlv .head::before{content:"";position:absolute;top:0;left:-6px;border:5px solid transparent;border-top:7px solid var(--accent,#e7b958);border-bottom:0}
.tlv .lanes:focus-visible{outline:2px solid var(--accent,#e7b958)}
.tlv .empty{grid-column:1/-1;padding:10px;opacity:.7}
@media (pointer:coarse){.tlv .nm,.tlv .lane{height:30px}.tlv .names{padding-top:24px}.tlv .ruler{height:24px}}
@media (prefers-reduced-motion:no-preference){.tlv .clip{transition:filter .15s}.tlv .clip:hover{filter:brightness(1.2)}}
`;

const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
const tlFmt = s => s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${+s.toFixed(1)}s`;
const fileBase = p => String(p ?? '').split('/').pop();
const clipLabel = c => c.name ? c.name : c.type === 'text' ? `“${String(c.text ?? '').replace(/\s+/g, ' ')}”` : fileBase(c.source);

/** Mount a timeline view in `host`. `onSeek(t)` is called while the visitor clicks, drags or uses the keyboard. */
function createTimelineView(host, { onSeek, label: aria = 'Timeline' } = {}) {
  const doc = host.ownerDocument;
  const root = doc.createElement('div'); root.className = 'tlv'; root.setAttribute('part', 'timeline');
  host.append(root);
  let tl = null, duration = 0, time = 0, head = null, lanes = null, ro = null, dragging = null;

  const seekFromEvent = e => {
    const r = lanes.getBoundingClientRect();
    onSeek?.(Math.min(duration, Math.max(0, (e.clientX - r.left) / r.width * duration)));
  };
  const onDown = e => { dragging = e.pointerId; lanes.setPointerCapture?.(e.pointerId); lanes.focus({ preventScroll: true }); seekFromEvent(e); };
  const onMove = e => { if (dragging === e.pointerId) seekFromEvent(e); };
  const onUp = e => { if (dragging === e.pointerId) { dragging = null; lanes.releasePointerCapture?.(e.pointerId); } };
  const onKey = e => {
    const step = e.shiftKey ? 5 : 1;
    const to = { ArrowLeft: time - step, ArrowDown: time - step, ArrowRight: time + step, ArrowUp: time + step, Home: 0, End: duration }[e.key];
    if (to == null) return;
    e.preventDefault(); onSeek?.(Math.min(duration, Math.max(0, to)));
  };

  function ticks() {
    const ruler = lanes?.querySelector('.ruler'); if (!ruler) return;
    const w = lanes.clientWidth || 600, step = STEPS.find(s => s / duration * w >= 56) ?? STEPS.at(-1);
    ruler.replaceChildren();
    for (let t = 0; t < duration - 1e-6; t += step) {
      const k = doc.createElement('div'); k.className = 'tick'; k.style.left = `${t / duration * 100}%`; k.textContent = tlFmt(t); ruler.append(k);
    }
  }

  function render(timeline) {
    tl = timeline; duration = timeline.composition.duration;
    root.replaceChildren();
    const rows = [...timeline.tracks].reverse(); // top layer first, like an editor
    if (!rows.length) { const e = doc.createElement('div'); e.className = 'empty'; e.textContent = 'No clips on screen yet.'; root.append(e); head = lanes = null; return; }
    const names = doc.createElement('div'); names.className = 'names';
    lanes = doc.createElement('div'); lanes.className = 'lanes'; lanes.tabIndex = 0;
    lanes.setAttribute('role', 'slider'); lanes.setAttribute('aria-label', `${aria}: playhead position`);
    lanes.setAttribute('aria-valuemin', '0'); lanes.setAttribute('aria-valuemax', String(+duration.toFixed(2)));
    const ruler = doc.createElement('div'); ruler.className = 'ruler'; lanes.append(ruler);
    for (const tr of rows) {
      const nm = doc.createElement('div'); nm.className = 'nm'; nm.title = `${tr.id} (layer ${tr.layer})`;
      nm.textContent = tr.id; if (tr.kind === 'audio') { const s = doc.createElement('small'); s.textContent = '♪'; nm.append(s); }
      names.append(nm);
      const lane = doc.createElement('div'); lane.className = 'lane'; lanes.append(lane);
      for (const c of timeline.clips) {
        if (c.track !== tr.id) continue;
        const len = c.end - c.start, el = doc.createElement('div');
        el.className = `clip ${c.type}`;
        el.style.left = `${c.start / duration * 100}%`; el.style.width = `${len / duration * 100}%`;
        el.title = `${c.type} ${clipLabel(c)}\n${c.start.toFixed(2)}s to ${c.end.toFixed(2)}s (${len.toFixed(2)}s) · line ${c.line}`;
        const s = doc.createElement('span'); s.textContent = clipLabel(c); el.append(s);
        for (const side of ['in', 'out']) {
          const tr2 = c.transitions?.[side]; if (!tr2) continue;
          const i = doc.createElement('i'); i.className = side + (tr2.type === 'crossfade' ? ' x' : '');
          i.style.width = `${Math.min(100, tr2.duration / len * 100)}%`; i.title = `${tr2.type} ${side} ${tr2.duration.toFixed(2)}s`; el.append(i);
        }
        for (const a of c.automation ?? []) {
          const b = doc.createElement('b'); b.style.left = `${(a.start - c.start) / len * 100}%`; b.style.width = `${Math.max(1, (a.end - a.start) / len * 100)}%`;
          b.title = `${a.property} to ${a.to} (${a.start.toFixed(2)}s to ${a.end.toFixed(2)}s)`; el.append(b);
        }
        lane.append(el);
      }
    }
    head = doc.createElement('div'); head.className = 'head'; lanes.append(head);
    root.append(names, lanes);
    lanes.addEventListener('pointerdown', onDown); lanes.addEventListener('pointermove', onMove);
    lanes.addEventListener('pointerup', onUp); lanes.addEventListener('pointercancel', onUp); lanes.addEventListener('keydown', onKey);
    ro?.disconnect();
    if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(ticks); ro.observe(lanes); }
    ticks(); setTime(time);
  }

  function setTime(t) {
    time = t;
    if (!head) return;
    head.style.left = `${Math.min(1, Math.max(0, t / duration)) * 100}%`;
    lanes.setAttribute('aria-valuenow', String(+t.toFixed(2))); lanes.setAttribute('aria-valuetext', `${tlFmt(t)} of ${tlFmt(duration)}`);
  }

  return { render, setTime, destroy() { ro?.disconnect(); root.remove(); tl = null; head = lanes = null; }, get element() { return root; } };
}
return { TL_CSS, createTimelineView };
})();

// --- playground/qew-playground.js
const { QewPlaygroundElement } = (() => {
// <qew-playground>: an embeddable, self-contained Qew editor + live preview + compact timeline.
//
//   <script type="module" src="qew-playground.js"></script>
//   <qew-playground src="show.qew" editable show-timeline autoplay></qew-playground>
//   <qew-playground editable show-source><script type="text/qew"> ... </script></qew-playground>
//
// It reuses the real compiler (core/timeline.js) and the real renderer (runtime/player.js); there is no second engine.
// See README.md in this folder for the full attribute, property, method and event reference.









const PG_CSS = `
:host{display:block;container-type:inline-size;--bg:#12161d;--pane:#1a1f29;--edge:#313947;--fg:#e8edf5;--fg2:#9da9b9;--accent:#e7b958;--ok:#7bd88f;--bad:#ff8585;--warn:#f2c14e;--ed:#0d1016;--radius:12px;color:var(--fg);font:14px/1.45 system-ui,sans-serif}
:host([theme=light]){--bg:#fbfaf7;--pane:#efece5;--edge:#cfc8bb;--fg:#1c232d;--fg2:#5d6773;--accent:#a8731a;--ok:#1f7a3a;--bad:#b3261e;--warn:#8a6100;--ed:#ffffff}
:host([hidden]){display:none}
*{box-sizing:border-box}
[hidden]{display:none!important}
.pg{position:relative;border:1px solid var(--edge);border-radius:var(--radius);background:var(--bg);overflow:hidden;display:flex;flex-direction:column;min-height:120px}
button{font:inherit;color:var(--fg);background:var(--pane);border:1px solid var(--edge);border-radius:7px;padding:5px 11px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;line-height:1.2}
button:hover:not(:disabled){border-color:var(--accent)}
button:disabled{opacity:.45;cursor:default}
button.primary{background:var(--accent);border-color:var(--accent);color:#16191e;font-weight:700}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
svg{width:16px;height:16px;fill:currentColor;flex:none}

.toolbar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 10px;border-bottom:1px solid var(--edge);background:var(--pane)}
.toolbar[hidden]{display:none}
.toolbar .sp{flex:1}
.pill{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;padding:3px 10px;border-radius:999px;border:1px solid var(--edge);color:var(--fg2);max-width:100%}
.pill.ok{color:var(--ok);border-color:currentColor}.pill.bad{color:var(--bad);border-color:currentColor}.pill.wait{color:var(--warn);border-color:currentColor}

.body{display:grid;grid-template-columns:minmax(0,1fr)}
.body.has-src.wide{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
.src{display:flex;flex-direction:column;min-width:0;border-bottom:1px solid var(--edge)}
.src[hidden]{display:none}
.has-src.wide .src{border-bottom:0;border-right:1px solid var(--edge)}
.ed{position:relative;flex:none;height:clamp(200px,34vh,320px);background:var(--ed);overflow:hidden}
.has-src.wide .ed{flex:1 1 0;height:auto;min-height:280px}
.ed.invalid{box-shadow:inset 3px 0 0 var(--bad)}.ed.valid{box-shadow:inset 3px 0 0 var(--ok)}
.gut,.hl,textarea{font:13px/20px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;tab-size:2;white-space:pre;margin:0}
.gut{position:absolute;left:0;top:0;bottom:0;width:44px;overflow:hidden;color:var(--fg2);text-align:right;user-select:none;-webkit-user-select:none;border-right:1px solid var(--edge);background:var(--ed);z-index:2;pointer-events:none}
.gut div,.hl .l{display:block;height:20px;padding:0 8px 0 0}
.hl .l{padding:0 12px 0 0;min-width:100%;width:max-content}
.gut .on,.hl .on{background:rgba(231,185,88,.14)}
.gut .on{color:var(--accent)}
.gut .bad{color:#fff;background:var(--bad);font-weight:700}.hl .bad{background:rgba(255,133,133,.2);box-shadow:inset 0 -2px 0 var(--bad)}
.gut .warn{color:var(--warn)}
.hl{position:absolute;left:44px;top:0;right:0;bottom:0;overflow:hidden;pointer-events:none;color:#c7e5d6;padding:8px 0 0 10px}
.hl code{display:block;font:inherit;will-change:transform}
textarea{position:absolute;left:44px;top:0;right:0;bottom:0;width:calc(100% - 44px);height:100%;resize:none;border:0;outline:0;overflow:auto;background:transparent;color:transparent;caret-color:var(--fg);padding:8px 12px 8px 10px;z-index:1;-webkit-text-size-adjust:100%}
textarea:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
textarea::selection{background:rgba(231,185,88,.35);color:transparent}
:host([theme=light]) .hl{color:#25503f}
.t-block{color:#e7b958;font-weight:600}.t-cmd{color:#7fc4f2;font-weight:600}.t-kw{color:#c792ea}.t-opt{color:#82cfc0}.t-minor{color:#8b97a8}
.t-str{color:#f5b971}.t-comment{color:#6b7686;font-style:italic}.t-time,.t-num{color:#9ec97a}.t-color{color:#f28e8e}
.t-const{color:#d9a6e8}.t-ref,.t-name{color:var(--fg)}.t-ref{font-style:italic}.t-err{background:rgba(242,142,142,.35)}
:host([theme=light]) .t-block{color:#8a5a00}:host([theme=light]) .t-cmd{color:#14609a}:host([theme=light]) .t-kw{color:#7b3fa6}:host([theme=light]) .t-opt{color:#0f7466}
:host([theme=light]) .t-str{color:#a35a00}:host([theme=light]) .t-time,:host([theme=light]) .t-num{color:#3d7a14}:host([theme=light]) .t-const{color:#8a3fa0}:host([theme=light]) .t-color{color:#b3261e}

.diag{max-height:150px;overflow:auto;border-top:1px solid var(--edge);background:var(--pane);font-size:12.5px}
.diag:empty{display:none}
.diag button{display:flex;width:100%;text-align:left;border:0;border-radius:0;background:none;padding:5px 12px;gap:8px;align-items:flex-start}
.diag button:hover{background:rgba(255,255,255,.05)}
.diag .sev{flex:none;font-weight:700;width:1.3em;text-align:center}
.diag .error .sev{color:var(--bad)}.diag .warning .sev{color:var(--warn)}.diag .info .sev{color:var(--fg2)}
.diag .where{flex:none;color:var(--fg2);font-variant-numeric:tabular-nums;min-width:8.5em}
.diag .act{margin:4px 12px 6px;font-size:12px;padding:3px 9px}
.hint{padding:4px 12px;font-size:11.5px;color:var(--fg2);border-top:1px solid var(--edge)}
.hint kbd{border:1px solid var(--edge);border-radius:3px;padding:0 4px;font:inherit;font-size:11px}

.view{min-width:0;display:flex;flex-direction:column;background:var(--bg)}
.vwrap{padding:10px 10px 0}
:host([bare]) .vwrap{padding:0}
.screen{position:relative;margin:0 auto;width:min(100%,calc(var(--maxh,62vh) * var(--ar,1.7778)));background:#000;border-radius:6px;overflow:hidden;cursor:pointer}
:host([actual-size]) .screen{width:min(100%,var(--natw,9999px))}
.screen:focus-visible{outline:2px solid var(--accent)}
.screen .msg{position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:12px;background:rgba(0,0,0,.55);color:#fff;z-index:3;font-size:13px}
.screen .msg[hidden]{display:none}
.screen .msg .big{width:56px;height:56px;border-radius:50%;background:var(--accent);color:#16191e;display:grid;place-items:center}
.screen .msg .big svg{width:26px;height:26px}
.screen:fullscreen{width:100vw;max-height:100vh;border-radius:0;display:grid;place-items:center;background:#000}
.screen:fullscreen .stagebox{width:min(100vw,calc(100vh * var(--ar,1.7778)))}
.stagebox{width:100%}
.ctl{display:flex;align-items:center;gap:6px;padding:8px 10px}
.ctl button{padding:0;width:34px;height:34px;justify-content:center;border-radius:50%;flex:none}
.ctl button[aria-pressed=true]{color:var(--accent);border-color:var(--accent)}
.ctl input[type=range]{flex:1;min-width:60px;accent-color:var(--accent);height:34px;margin:0}
.ctl .time{font-variant-numeric:tabular-nums;font-size:12.5px;color:var(--fg2);min-width:7.5em;text-align:center}
@media (max-width:420px){.ctl .time{min-width:0;font-size:11.5px}.ctl button{width:32px;height:32px}}
@media (pointer:coarse){.ctl button{width:42px;height:42px}.toolbar button{padding:9px 12px}.exp button{padding:8px 12px}}
.tl{padding:2px 10px 10px}
.tl[hidden]{display:none}
.tl{max-height:300px;overflow:auto}
.exp{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 10px;border-top:1px solid var(--edge)}
.exp[hidden]{display:none}
.exp b{font-size:11.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--fg2);margin-right:4px}
.exp button{font-size:12.5px;padding:4px 10px}
.exp button[aria-pressed=true]{border-color:var(--ok);color:var(--ok)}
.expnote{padding:0 10px 8px;font-size:12.5px;color:var(--fg2)}
.expnote:empty{display:none}
.toast{position:absolute;right:10px;bottom:10px;background:var(--pane);border:1px solid var(--accent);border-radius:8px;padding:6px 12px;font-size:12.5px;z-index:9;max-width:80%}
.toast[hidden]{display:none}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (prefers-reduced-motion:no-preference){button{transition:border-color .12s,background .12s}}
${TL_CSS}
`;

const ICON = {
  play: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg>',
  pause: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2h3.2v12H3.5zM9.3 2h3.2v12H9.3z"/></svg>',
  restart: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2h2v5l8-5v12L5 9v5H3z"/></svg>',
  vol: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6h3l4-3v10L5 10H2zM11 5.5a3.5 3.5 0 010 5l-.9-.9a2.2 2.2 0 000-3.2zM12.7 3.8a6 6 0 010 8.4l-.9-.9a4.7 4.7 0 000-6.6z"/></svg>',
  mute: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6h3l4-3v10L5 10H2zM11 6l1.4 1.4L13.8 6l.9.9L13.3 8.3l1.4 1.4-.9.9-1.4-1.4-1.4 1.4-.9-.9 1.4-1.4L10.1 6.9z"/></svg>',
  loop: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 7a4 4 0 014-4h4V1l3 3-3 3V5H7a2 2 0 00-2 2zm10 2a4 4 0 01-4 4H5v2l-3-3 3-3v2h4a2 2 0 002-2z"/></svg>',
  full: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h5v2H4v3H2zM9 2h5v5h-2V4H9zM2 9h2v3h3v2H2zM12 9h2v5H9v-2h3z"/></svg>',
};

const label = (n, t) => { n.title = t; n.setAttribute('aria-label', t); };
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k != null)); return n; };
const escHtml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clock = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const dedent = t => {
  const lines = t.replace(/^\s*\n/, '').replace(/\s+$/, '').split('\n');
  const ind = Math.min(...lines.filter(l => l.trim()).map(l => l.match(/^ */)[0].length));
  return lines.map(l => l.slice(Number.isFinite(ind) ? ind : 0)).join('\n');
};
const indentOf = l => l.match(/^ */)[0].length;
const BLOCK = /^(at|after|with|every)\b/;
const STUDIO_URL = "https://chrisrobison.github.io/qew-studio/packages/studio/index.html";
const NO_MEDIA = 'data:,';

class QewPlaygroundElement extends HTMLElement {
  static observedAttributes = ['src', 'editable', 'readonly', 'show-source', 'show-timeline', 'show-toolbar', 'loop', 'muted', 'layout', 'webaudio', 'base', 'manual', 'theme'];

  constructor() {
    super();
    this._root = this.attachShadow({ mode: 'open' });
    this._gen = 0; this._loadGen = 0; this._seq = 0; this._built = false;
    this._diagnostics = []; this._timeline = null; this._lastKey = null; this._player = null;
    this._original = ''; this._baseUrl = null; this._experiments = []; this._untrusted = false; this._allowExternal = false; this._blocked = [];
    this._media = new Map(); this._applied = new Map(); this._live = new Set(); this._tabFree = false; this._wantPlay = false; this._visible = true;
    this._ready = new Promise(r => { this._resolveReady = r; });
  }

  // --- lifecycle -------------------------------------------------------------------------------
  connectedCallback() {
    this._connected = true;
    if (!this._built) this._build();
    this._applyAttrs();
    if (this._booted) return;
    const boot = () => { if (this._connected && !this._booted) { this._booted = true; this._boot(); } };
    if (typeof IntersectionObserver === 'undefined') { boot(); return; }
    this._io = new IntersectionObserver(entries => {
      this._visible = entries.at(-1).isIntersecting;
      if (this._visible) boot();
      else if (this._player?.playing) { this._resumeOnVisible = true; this._player.pause(); }
      if (this._visible && this._resumeOnVisible) { this._resumeOnVisible = false; this._player?.play().catch(() => {}); }
    }, { rootMargin: '150px' });
    this._io.observe(this);
  }
  disconnectedCallback() {
    this._connected = false; this._gen++; this._loadGen++; this._seq++;
    if (this._ta) this._pendingSource = this._ta.value;
    this._io?.disconnect(); this._io = null;
    clearTimeout(this._debounce); clearTimeout(this._toastTimer);
    this._destroyPlayer(); this._tlv?.destroy(); this._tlv = null;
    if (document.fullscreenElement === this._screen) document.exitFullscreen?.().catch(() => {});
    this._ro?.disconnect(); this._ro = null;
    this._booted = false; this._built = false; this._root.replaceChildren();
  }
  attributeChangedCallback(name, old, val) {
    if (old === val || !this._built) return;
    if (name === 'src' && this._booted) this.load(val).catch(() => {});
    else if (name === 'manual') this._status();
    else this._applyAttrs();
  }

  // --- public API ------------------------------------------------------------------------------
  /** The Qew source in the editor. Setting it replaces the text and compiles immediately. */
  get source() { return this._ta?.value ?? this._pendingSource ?? ''; }
  set source(text) { this._setSource(String(text), { undoable: false }); }
  /** Errors and warnings from the latest compile (`{severity, line, column, message}`), plus media problems. */
  get diagnostics() { return [...this._diagnostics, ...this._mediaDiagnostics()]; }
  /** True when the current source compiled; the preview always shows the last source that did. */
  get valid() { return !this._diagnostics.some(d => d.severity === 'error'); }
  /** The last successfully compiled timeline (see SPEC.md §5), or null. */
  get timeline() { return this._timeline; }
  get ready() { return this._ready; }
  get currentTime() { return this._player?.currentTime ?? 0; } set currentTime(t) { this.seek(t); }
  get duration() { return this._timeline?.composition.duration ?? 0; }
  get paused() { return !this._player?.playing; }
  get editable() { return this.hasAttribute('editable') && !this.hasAttribute('readonly'); } set editable(v) { this.toggleAttribute('editable', !!v); }
  get readOnly() { return this.hasAttribute('readonly'); } set readOnly(v) { this.toggleAttribute('readonly', !!v); }
  get loop() { return this.hasAttribute('loop'); } set loop(v) { this.toggleAttribute('loop', !!v); }
  get muted() { return this.hasAttribute('muted'); } set muted(v) { this.toggleAttribute('muted', !!v); }
  get autoplay() { return this.hasAttribute('autoplay'); } set autoplay(v) { this.toggleAttribute('autoplay', !!v); }
  /** Guided experiments: `[{ label, hint?, seek?, edits: [{ find, replace, all? }] }]`. Each button edits the source text. */
  get experiments() { return this._experiments; }
  set experiments(list) { this._experiments = Array.isArray(list) ? list : []; if (this._built) this._drawExperiments(); }
  /** Base URL that relative media paths resolve against (default: the `.qew` file's folder, else the `base` attribute, else the page). */
  get baseUrl() { return this._baseUrl ?? document.baseURI; } set baseUrl(u) { this._baseUrl = u; }

  set(name, value) {
    if (!this._timeline) throw new Error('Compile a timeline before setting variables');
    if (!this._player) this._createPlayer(this._timeline, this.baseUrl);
    this._player.set(name, value); return this;
  }
  get(name) {
    if (!this._timeline) throw new Error('Compile a timeline before reading variables');
    if (!this._player) this._createPlayer(this._timeline, this.baseUrl);
    return this._player.get(name);
  }
  get variables() { return this._player?.variables ?? Object.fromEntries(Object.entries(this._timeline?.variables ?? {}).map(([k, v]) => [k, structuredClone(v.value)])); }

  async play() { await this._ensurePlayer(); if (this._posterShown) { this._posterShown = false; this._player?.seek(0); } await this._player?.play(); this._sync(); }
  pause() { this._player?.pause(); this._wantPlay = false; this._sync(); }
  toggle() { return this.paused ? this.play() : this.pause(); }
  seek(t) { this._posterShown = false; this._player?.seek(t); this._sync(); }
  restart() { this.seek(0); return this.play(); }
  /** Restore the source the playground started with. Undoable with Ctrl/Cmd+Z. */
  reset() { this._setSource(this._original, { undoable: true }); this._clearExperimentState(); this._toast('Reset to the original'); }
  /** Compile now (cancels any pending debounce). Returns true when the source compiled. */
  compile() { clearTimeout(this._debounce); return this._compileNow(); }
  /** Load a `.qew` file by URL, replacing the source; it becomes the new "original" for Reset. */
  async load(url) {
    const gen = ++this._loadGen;
    if (!this._built) this._build();
    this._booted = true;
    this._showMsg('Loading…');
    try {
      const abs = new URL(url, document.baseURI), res = await fetch(abs);
      if (!res.ok) throw new Error(`Could not load ${abs.pathname.split('/').pop()} (${res.status})`);
      const text = await res.text();
      if (gen !== this._loadGen) return;
      this._baseUrl = this.getAttribute('base') ? new URL(this.getAttribute('base'), document.baseURI).href : abs.href;
      this._original = text; this._untrusted = false;
      this._setSource(text, { undoable: false }); this._clearExperimentState();
      await this._compiling;
      if (gen === this._loadGen) this._resolveReady(this);
    } catch (e) {
      if (gen !== this._loadGen) return;
      this._showMsg(e.message, true); this._diagnostics = [{ severity: 'error', line: null, column: null, message: e.message }]; this._status(); this._drawDiag();
      this._emit('error', { message: e.message, fatal: true });
      throw e;
    }
  }
  async copy() {
    const text = this.source;
    try { await navigator.clipboard.writeText(text); }
    catch { const t = el('textarea', { value: text }); this._root.append(t); t.select(); try { document.execCommand('copy'); } finally { t.remove(); } }
    this._toast('Copied the Qew source');
  }
  download(name) {
    const url = URL.createObjectURL(new Blob([this.source], { type: 'text/plain;charset=utf-8' }));
    const a = el('a', { href: url, download: name ?? `${this._slug()}.qew` }); this._root.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  /** Link that restores this composition: this page + `#qew=…` if the element has an `id`, else a Studio link. Null when it is too large. */
  async shareUrl() {
    const enc = await encodeSource(this.source);
    if (enc.length > MAX_FRAGMENT) return null;
    const base = this._shareBase();
    if (this.id) { const u = new URL(location.href); u.hash = buildFragment({ enc, pg: this.id }); return u.href; }
    return `${STUDIO_URL}#${buildFragment({ enc, base })}`;
  }
  async share() {
    const url = await this.shareUrl();
    if (!url) { this.download(); this._toast('Too large for a link. Downloaded the .qew file instead.'); return null; }
    try { await navigator.clipboard.writeText(url); this._toast('Link copied. Anyone can open it; nothing is uploaded.'); }
    catch { this._toast(url); }
    return url;
  }
  /** Open the current (edited) source in Qew Studio in a new tab. */
  async openInStudio() {
    const src = this.source, base = this._shareBase(), studio = new URL(this.getAttribute('studio-url') ?? STUDIO_URL, document.baseURI);
    let href;
    if (studio.origin === location.origin) {            // same origin (GitHub Pages): hand over through localStorage, any size
      try { putHandoff(localStorage, { source: src, base, title: this._timeline?.composition.title }); href = `${studio.href}#handoff`; } catch { /* storage blocked: use the fragment */ }
    }
    if (!href) {
      const enc = await encodeSource(src);
      if (enc.length > MAX_FRAGMENT) { this.download(); this._toast('Too large to pass in a link. Downloaded the .qew file; open it from Studio’s Open button.'); return; }
      href = `${studio.href.split('#')[0]}#${buildFragment({ enc, base })}`;
    }
    window.open(href, '_blank', 'noopener');
  }

  // --- construction ----------------------------------------------------------------------------
  _build() {
    this._built = true;
    const r = this._root;
    r.innerHTML = `<style>${PG_CSS}</style>
<div class="pg" part="root">
  <div class="toolbar" part="toolbar" role="toolbar" aria-label="Playground actions"></div>
  <div class="body"><section class="src" part="source"><div class="ed" part="editor"><div class="gut" aria-hidden="true"></div><pre class="hl" aria-hidden="true"><code></code></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-label="Qew source"></textarea></div><div class="diag" part="diagnostics"></div><div class="hint" hidden></div></section>
  <section class="view" part="view"><div class="vwrap"><div class="screen" part="screen" tabindex="0" role="group" aria-label="Composition preview. Press space to play or pause."><div class="stagebox"></div><div class="msg" hidden></div></div></div>
  <div class="ctl" part="controls"></div><div class="tl" part="timeline" hidden></div><div class="exp" part="experiments" hidden></div><div class="expnote" aria-live="polite"></div></section></div>
  <div class="toast" role="status" hidden></div><div class="sr" aria-live="polite"></div>
</div>`;
    const $ = s => r.querySelector(s);
    this._body = $('.body'); this._tb = $('.toolbar'); this._src = $('.src'); this._ed = $('.ed'); this._gut = $('.gut'); this._code = $('.hl code'); this._hl = $('.hl');
    this._ta = $('textarea'); this._diag = $('.diag'); this._hint = $('.hint'); this._screen = $('.screen'); this._stagebox = $('.stagebox'); this._msg = $('.msg');
    this._ctl = $('.ctl'); this._tlHost = $('.tl'); this._exp = $('.exp'); this._expnote = $('.expnote'); this._toastEl = $('.toast'); this._sr = $('.sr');
    this._buildToolbar(); this._buildControls(); this._wireEditor(); this._wireScreen();
    this._tlv = createTimelineView(this._tlHost, { onSeek: t => this.seek(t) });
    if (typeof ResizeObserver !== 'undefined') { this._ro = new ResizeObserver(() => this._body.classList.toggle('wide', this._wide())); this._ro.observe(this._body); }
    if (this._pendingSource != null) { this._ta.value = this._pendingSource; this._paint(); }
  }

  _buildToolbar() {
    const b = (label, fn, cls = '') => { const x = el('button', { type: 'button', className: cls, textContent: label }); x.addEventListener('click', fn); return x; };
    this._btn = {
      undo: b('↶', () => this._history('undo')), redo: b('↷', () => this._history('redo')),
      reset: b('Reset', () => this.reset()), copy: b('Copy', () => this.copy()), dl: b('Download .qew', () => this.download()),
      studio: b('Open in Studio', () => this.openInStudio(), 'primary'), share: b('Share', () => this.share()), run: b('▶ Run', () => this.compile(), 'primary'),
    };
    this._btn.undo.title = 'Undo (Ctrl/Cmd+Z)'; this._btn.undo.setAttribute('aria-label', 'Undo');
    this._btn.redo.title = 'Redo (Ctrl/Cmd+Shift+Z)'; this._btn.redo.setAttribute('aria-label', 'Redo');
    this._pill = el('span', { className: 'pill', role: 'status' });
    this._tb.append(this._btn.undo, this._btn.redo, this._btn.reset, this._btn.copy, this._btn.dl, this._btn.share, this._btn.studio, this._btn.run, el('span', { className: 'sp' }), this._pill);
  }

  _buildControls() {
    const b = (key, icon, text, fn) => { const x = el('button', { type: 'button', innerHTML: icon }); label(x, text); x.addEventListener('click', fn); this[key] = x; return x; };
    this._seekEl = el('input', { type: 'range', min: 0, max: 1, step: 0.01, value: 0 }); this._seekEl.setAttribute('aria-label', 'Seek');
    this._seekEl.addEventListener('input', () => this.seek(+this._seekEl.value));
    this._timeEl = el('span', { className: 'time', textContent: '0:00.0 / 0:00.0' });
    this._ctl.append(b('_bPlay', ICON.play, 'Play', () => this.toggle()), b('_bRestart', ICON.restart, 'Restart', () => this.restart()), this._seekEl, this._timeEl,
      b('_bMute', ICON.vol, 'Mute', () => { this.muted = !this.muted; }), b('_bLoop', ICON.loop, 'Loop', () => { this.loop = !this.loop; }),
      b('_bFull', ICON.full, 'Fullscreen', () => this._fullscreen()));
    this._bLoop.setAttribute('aria-pressed', 'false'); this._bMute.setAttribute('aria-pressed', 'false');
    if (!document.fullscreenEnabled) this._bFull.hidden = true;
  }

  _wireScreen() {
    this._screen.addEventListener('click', e => { if (!e.target.closest('.msg button')) this.toggle(); });
    this._screen.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); this.toggle(); } });
  }

  _fullscreen() {
    if (document.fullscreenElement === this._screen) document.exitFullscreen?.();
    else this._screen.requestFullscreen?.().catch(() => this._toast('Fullscreen is not available here'));
  }

  // --- editor ----------------------------------------------------------------------------------
  _wireEditor() {
    const ta = this._ta;
    ta.addEventListener('input', () => { this._paint(); this._edited(); });
    ta.addEventListener('scroll', () => this._scroll());
    ta.addEventListener('keydown', e => this._key(e));
    ta.addEventListener('blur', () => { this._tabFree = false; });
    ta.addEventListener('focus', () => { this._hint.hidden = !this.editable; });
  }

  _edited() {
    this._clearExperimentState(true);
    if (this.hasAttribute('manual')) { this._dirty = true; this._status(); return; }
    this._status('wait');
    clearTimeout(this._debounce);
    this._debounce = setTimeout(() => this._compileNow(), 300);
    this._emit('change', { source: this._ta.value });
  }

  /** Replace the editor text. `undoable` keeps the browser's undo stack (Ctrl+Z restores the previous text). */
  _setSource(text, { undoable }) {
    this._pendingSource = text;
    if (!this._ta) return;
    const ta = this._ta;
    if (undoable && this.isConnected) {
      const prev = this._root.activeElement; ta.focus({ preventScroll: true }); ta.select();
      let done = false; try { done = document.execCommand('insertText', false, text); } catch { /* fall back */ }
      if (!done) ta.value = text;
      prev?.focus?.({ preventScroll: true });
    } else ta.value = text;
    this._paint(); clearTimeout(this._debounce); this._dirty = false;
    if (this._booted) this._compileNow(); else this._pendingCompile = true;
  }

  _history(cmd) { this._ta.focus({ preventScroll: true }); try { document.execCommand(cmd); } catch { /* unsupported */ } }

  _key(e) {
    const ta = this._ta;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); this.compile(); return; }
    if (!this.editable) return;
    if (e.key === 'Escape') { this._tabFree = true; this._toast('Tab now leaves the editor'); return; }
    if (e.key === 'Tab' && !this._tabFree) {
      e.preventDefault();
      const v = ta.value, s = ta.selectionStart, en = ta.selectionEnd;
      if (s !== en || e.shiftKey) {
        const from = v.lastIndexOf('\n', s - 1) + 1, to = en, block = v.slice(from, to).split('\n');
        const out = block.map(l => e.shiftKey ? l.replace(/^( {1,2}|\t)/, '') : '  ' + l).join('\n');
        ta.setSelectionRange(from, to); this._insert(out);
        ta.setSelectionRange(from, from + out.length);
      } else this._insert('  ');
      this._paint(); this._edited(); return;
    }
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.isComposing) {
      const v = ta.value, s = ta.selectionStart, ls = v.lastIndexOf('\n', s - 1) + 1, line = v.slice(ls, s);
      let ind = indentOf(line);
      if (BLOCK.test(line.trim()) && ta.selectionStart === ta.selectionEnd) ind += 2;
      e.preventDefault(); this._insert('\n' + ' '.repeat(ind)); this._paint(); this._edited();
    }
  }

  _insert(text) {
    const ta = this._ta;
    let ok = false; try { ok = document.execCommand('insertText', false, text); } catch { /* fall back */ }
    if (!ok) ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
  }

  /** Re-render highlight layer and gutter: one block per line, with error / warning / "on screen now" classes. */
  _paint() {
    const lines = this._ta.value.split('\n'), bad = new Map(), warn = new Set();
    for (const d of this._diagnostics) if (d.line) (d.severity === 'error' ? bad.set(d.line, d) : warn.add(d.line));
    this._lines = lines;
    const cls = n => `${this._live.has(n) ? ' on' : ''}${bad.has(n) ? ' bad' : ''}`;
    this._code.innerHTML = lines.map((l, i) => `<span class="l${cls(i + 1)}">${tokenizeLine(l).map(t => t.c ? `<span class="t-${t.c}">${escHtml(t.s)}</span>` : escHtml(t.s)).join('') || ' '}</span>`).join('');
    this._gut.innerHTML = `<div style="height:8px"></div>` + lines.map((_, i) => `<div class="${cls(i + 1).trim()}${warn.has(i + 1) ? ' warn' : ''}">${i + 1}</div>`).join('');
    this._scroll();
  }
  _scroll() {
    const ta = this._ta;
    this._code.style.transform = `translate(${-ta.scrollLeft}px,${-ta.scrollTop}px)`;
    this._gut.style.transform = `translateY(${-ta.scrollTop}px)`;
  }

  /** Lines that belong to the clips on screen at time `t` (a clip line plus the indented property lines under it). */
  _liveLines(t) {
    const out = new Set(), lines = this._lines ?? [], tl = this._timeline;
    if (!tl || !this._srcVisible()) return out;
    for (const c of tl.clips) {
      if (c.start > t + 1e-6 || c.end <= t) continue;
      let n = c.line; out.add(n);
      const base = indentOf(lines[n - 1] ?? '');
      while (n < lines.length && (!lines[n].trim() || indentOf(lines[n]) > base) && !BLOCK.test(lines[n].trim())) { if (lines[n].trim()) out.add(n + 1); n++; }
    }
    return out;
  }
  _srcVisible() { return !this._src.hidden; }

  _jump(d) {
    if (!d.line || !this._srcVisible()) return;
    const ta = this._ta, lines = ta.value.split('\n');
    let pos = 0; for (let i = 0; i < d.line - 1; i++) pos += lines[i].length + 1;
    const from = pos + Math.max(0, (d.column ?? 1) - 1);
    ta.focus({ preventScroll: true }); ta.setSelectionRange(from, pos + (lines[d.line - 1]?.length ?? 0));
    ta.scrollTop = Math.max(0, (d.line - 3) * 20); this._scroll();
  }

  // --- boot, attributes, source loading --------------------------------------------------------
  _applyAttrs() {
    const has = a => this.hasAttribute(a);
    const showSrc = has('show-source') || has('editable') || has('readonly');
    this._src.hidden = !showSrc; this._body.classList.toggle('has-src', showSrc);
    this._ta.readOnly = !this.editable;
    this._hint.innerHTML = 'Tab indents · <kbd>Esc</kbd> then <kbd>Tab</kbd> leaves the editor · <kbd>Ctrl/⌘</kbd>+<kbd>Enter</kbd> runs';
    this._hint.hidden = !this.editable || !showSrc;
    this._tb.hidden = !has('show-toolbar');
    this._btn.undo.hidden = this._btn.redo.hidden = !this.editable;
    this._btn.reset.hidden = !this.editable && !this._experiments.length;
    this._btn.run.hidden = !has('manual') || !this.editable;
    this._tlHost.hidden = !has('show-timeline');
    this._bLoop.setAttribute('aria-pressed', String(this.loop)); this._bMute.setAttribute('aria-pressed', String(this.muted));
    this._bMute.innerHTML = this.muted ? ICON.mute : ICON.vol; label(this._bMute, this.muted ? 'Unmute' : 'Mute');
    this._player?.setMuted(this.muted);
    this._body.classList.toggle('wide', this._wide());
    this._drawExperiments();
    this._status();
  }

  async _boot() {
    const gen = this._gen;
    try {
      const hash = parseFragment(location.hash);
      const mine = hash.enc && (this.id ? hash.pg === this.id : this.hasAttribute('hash') && !hash.pg);
      const src = this.getAttribute('src'), inline = this.querySelector('script[type="text/qew"]');
      if (src) await this.load(src);
      else if (inline) { this._original = dedent(inline.textContent); this._baseUrl = this.getAttribute('base') ? new URL(this.getAttribute('base'), document.baseURI).href : null; this._setSource(this._original, { undoable: false }); }
      else if (this._pendingSource == null) this._setSource('', { undoable: false });
      else { this._original ||= this._pendingSource; }
      if (gen !== this._gen) return;
      if (mine) {
        try {
          const shared = await decodeSource(hash.enc);
          if (gen !== this._gen) return;
          this._untrusted = true; this._allowExternal = false;
          this._setSource(shared, { undoable: false }); this._toast('Opened the composition from the link');
        } catch (e) { this._toast(`Could not open the shared link: ${e.message}`); }
      }
      if (this._pendingCompile || !this._timeline) await this._compileNow();
      await this._compiling;
      this._resolveReady(this);
    } catch { this._resolveReady(this); /* load() already reported the failure */ }
  }

  // --- compile ---------------------------------------------------------------------------------
  _compileNow() {
    const seq = ++this._seq, text = this._ta?.value ?? this._pendingSource ?? '';
    this._pendingCompile = false; this._dirty = false;
    let tl;
    try {
      const doc = parse(text), opts = { seed: this.getAttribute('seed') ?? undefined };
      if (doc.includes.length) {
        const base = this.baseUrl;
        this._compiling = compileProject({ name: new URL(base).pathname.split('/').pop() || 'main.qew', text }, { ...opts, read: fetchReader(base) })
          .then(({ timeline }) => this._compiled(seq, timeline)).catch(err => this._compileFailed(seq, text, err));
        return this._compiling;
      }
      tl = compileTimeline(doc, opts);
    }
    catch (err) { return this._compileFailed(seq, text, err); }
    this._compiling = null;
    return this._compiled(seq, tl);
  }
  _compileFailed(seq, text, err) {
    if (seq !== this._seq) return false;
    this._diagnostics = [fromError(text, err)];
    this._after(false); this._emit('compile', { ok: false, diagnostics: this.diagnostics }); return false;
  }
  _compiled(seq, tl) {
    if (seq !== this._seq) return false;
    this._diagnostics = tl.warnings.map(fromWarning);
    this._timeline = tl;
    this._hideMsg();
    const base = this.baseUrl;
    this._blocked = this._untrusted && !this._allowExternal ? externalMedia(tl, base, location.origin) : [];
    this._applyTimeline(tl, base);
    this._after(true); this._emit('compile', { ok: true, diagnostics: this.diagnostics, duration: tl.composition.duration });
    return true;
  }

  _after(ok) {
    this._paint(); this._status(); this._drawDiag();
    this._ed.classList.toggle('valid', ok && this._diagnostics.every(d => d.severity !== 'error') && this._booted && !!this._ta.value.trim());
    this._ed.classList.toggle('invalid', !ok);
  }

  _applyTimeline(tl, base) {
    const comp = tl.composition;
    this._screen.style.setProperty('--ar', String(comp.width / comp.height));
    this._screen.style.setProperty('--natw', `${comp.width}px`);
    this._seekEl.max = comp.duration;
    this._tlv.render(tl);
    const key = JSON.stringify(tl) + '|' + base + '|' + this._blocked.join(',');
    if (key !== this._lastKey) {                       // identical timeline (a comment or whitespace edit): keep media untouched
      this._lastKey = key;
      this._assets = Object.fromEntries(this._blocked.map(s => [s, NO_MEDIA]));
      if (this._player) { this._player.opts.baseUrl = base; this._player.opts.assets = this._assets; this._player.load(tl); }
      else if (this._visible) this._createPlayer(tl, base);
    }
    this._sync();
    if (this._firstPlay === undefined && this._player) { this._firstPlay = true; if (this.hasAttribute('autoplay')) this.play().catch(() => {}); else this._applyPoster(); }
  }

  async _ensurePlayer() {
    if (!this._player && this._timeline) this._createPlayer(this._timeline, this.baseUrl);
  }

  _createPlayer(tl, base) {
    this._media.clear();
    const p = this._player = new QewPlayer(this._stagebox, tl, { baseUrl: base, assets: this._assets, webAudio: this.hasAttribute('webaudio') });
    p.setMuted(this.muted);
    for (const t of ['play', 'pause', 'seeked', 'timeupdate', 'stalled', 'resumed', 'variablechange']) p.on(t, d => { this._sync(); this._emit(t, d); });
    p.on('ended', d => {
      this._sync(); this._emit('ended', d);
      if (this.loop) { p.seek(0); p.play().catch(() => {}); }
    });
    p.on('mediaerror', d => { this._media.set(d.source, d); this._drawDiag(); this._status(); this._emit('mediaerror', d); });
    p.on('autoplayblocked', () => { p.pause(); this._applyPoster(); this._showClickToPlay(); });
  }

  _destroyPlayer() { try { this._player?.destroy(); } catch { /* already gone */ } this._player = null; this._lastKey = null; }

  // --- UI state --------------------------------------------------------------------------------
  _mediaDiagnostics() {
    const out = [...this._media.values()].filter(d => !this._blocked.includes(d.source)).map(d => ({ severity: 'warning', line: d.line ?? null, column: null, message: `Could not load media '${d.source}'. Check the path (relative paths start from ${this._where()}).` }));
    for (const s of this._blocked) out.push({ severity: 'info', line: null, column: null, message: `Blocked external media '${s}' from the shared link.` });
    return out;
  }
  _where() { try { return new URL('./', this.baseUrl).pathname; } catch { return 'the page'; } }

  _status(mode) {
    const errs = this._diagnostics.filter(d => d.severity === 'error'), p = this._pill;
    if (!p) return;
    p.className = 'pill'; p.hidden = false;
    if (this.hasAttribute('manual') && this._dirty) { p.className = 'pill wait'; p.textContent = '● Edited. Press Run (Ctrl/⌘+Enter)'; return; }
    if (mode === 'wait') { p.className = 'pill wait'; p.textContent = '… compiling'; return; }
    if (errs.length) { const d = errs[0]; p.className = 'pill bad'; p.textContent = `✕ ${where(d) || 'Error'}: ${d.message}`; p.title = 'Showing the last version that compiled'; return; }
    const n = this.diagnostics.filter(d => d.severity === 'warning').length;
    p.className = `pill ${this._timeline ? 'ok' : ''}`;
    p.textContent = this._timeline ? `✓ Compiled${n ? `, ${n} warning${n > 1 ? 's' : ''}` : ''}` : 'Ready';
    p.title = '';
  }

  _drawDiag() {
    const all = this.diagnostics;
    this._diag.replaceChildren();
    if (!all.length) return;
    for (const d of all) {
      const b = el('button', { type: 'button', className: d.severity }, el('span', { className: 'sev', textContent: d.severity === 'error' ? '✕' : d.severity === 'warning' ? '!' : 'i' }),
        el('span', { className: 'where', textContent: where(d) || d.severity }), el('span', { textContent: d.message }));
      b.title = d.line ? 'Jump to this line' : '';
      b.addEventListener('click', () => this._jump(d));
      this._diag.append(b);
    }
    if (this._blocked.length) {
      const a = el('button', { type: 'button', className: 'act', textContent: 'Allow external media' });
      a.addEventListener('click', () => { this._allowExternal = true; this._compileNow(); });
      this._diag.append(a);
    }
    const errs = all.filter(d => d.severity === 'error');
    if (errs.length) this._sr.textContent = `Error ${where(errs[0])}: ${errs[0].message}`;
    this._emit('diagnostics', { diagnostics: all });
  }

  _sync() {
    const p = this._player;
    if (!p) return;
    const t = p.currentTime, d = this.duration, playing = p.playing;
    this._bPlay.innerHTML = playing ? ICON.pause : ICON.play; label(this._bPlay, playing ? 'Pause' : 'Play');
    this._seekEl.value = t;
    this._timeEl.textContent = `${clock(t)} / ${clock(d)}`;
    this._tlv.setTime(t);
    if (this._srcVisible()) {
      const live = this._liveLines(t);
      if (live.size !== this._live.size || [...live].some(n => !this._live.has(n))) { this._live = live; this._paint(); }
    }
    if (playing) this._hideMsg(true);
  }

  /** `poster` (seconds): while nothing has played, show that moment instead of frame 0 (a title that fades in is not on screen at 0 s). Playing starts from 0. */
  _applyPoster() {
    const t = parseFloat(this.getAttribute('poster')), p = this._player;
    if (!(t > 0) || !p || p.playing || p.currentTime >= 1) return;
    p.seek(Math.min(t, this.duration)); this._posterShown = true; this._sync();
  }
  _showClickToPlay() {
    this._msg.hidden = false; this._msg.innerHTML = `<button type="button" class="big" aria-label="Play">${ICON.play}</button>`;
    this._msg.querySelector('button').addEventListener('click', e => { e.stopPropagation(); this._hideMsg(true); this.play().catch(() => {}); });
    this._msg.dataset.kind = 'click';
  }
  _showMsg(text) { this._msg.hidden = false; this._msg.dataset.kind = 'info'; this._msg.textContent = text; }
  _hideMsg(clickToo) { if (this._msg.dataset.kind !== 'click' || clickToo) { this._msg.hidden = true; delete this._msg.dataset.kind; } }

  _toast(text) {
    this._toastEl.textContent = text; this._toastEl.hidden = false; this._sr.textContent = text;
    clearTimeout(this._toastTimer); this._toastTimer = setTimeout(() => { this._toastEl.hidden = true; }, 3500);
  }

  // --- experiments -----------------------------------------------------------------------------
  _drawExperiments() {
    if (!this._exp) return;
    this._exp.replaceChildren();
    this._exp.hidden = !this._experiments.length;
    if (!this._experiments.length) return;
    this._exp.append(el('b', { textContent: 'Try changing' }));
    this._experiments.forEach((x, i) => {
      const b = el('button', { type: 'button', textContent: x.label }); b.dataset.i = i; b.title = x.hint ?? '';
      b.addEventListener('click', () => this._runExperiment(i));
      this._exp.append(b);
    });
    this._exp.append(el('button', { type: 'button', textContent: '↺ Undo all', hidden: true }));
    this._exp.lastChild.addEventListener('click', () => this.reset());
    this._exp.lastChild.className = 'undoall';
    this._btn.reset.hidden = !this.editable && !this._experiments.length;
  }
  _runExperiment(i) {
    const x = this._experiments[i], res = applyExperiment(this.source, x);
    if (!res.ok) { this._toast('That experiment edits text that is no longer in the source. Reset to try it again.'); return; }
    if (!this.editable) this._ta.readOnly = false;
    this._setSource(res.source, { undoable: true });
    if (!this.editable) this._ta.readOnly = true;
    this._expnote.textContent = x.hint ?? ''; this._applied.set(i, this.source);
    this._markExperiments();
    if (x.seek != null) this.seek(x.seek);
    this._emit('experiment', { index: i, experiment: x });
  }
  _markExperiments() {
    const src = this.source;
    this._exp?.querySelectorAll('button[data-i]').forEach(b => b.setAttribute('aria-pressed', String(this._applied.get(+b.dataset.i) === src)));
    const any = this._exp?.querySelector('[aria-pressed=true]'); const u = this._exp?.querySelector('.undoall'); if (u) u.hidden = !any;
  }
  _clearExperimentState(typing) { if (!typing) { this._expnote.textContent = ''; this._applied.clear(); } this._markExperiments(); }

  /** Side-by-side? `layout=horizontal` forces it, `vertical` forbids it, otherwise it depends on the element's width. */
  _wide() { const l = this.getAttribute('layout'); return l === 'horizontal' || (l !== 'vertical' && this._body.clientWidth >= 760); }
  // --- misc ------------------------------------------------------------------------------------
  _shareBase() { try { return new URL('./', this.baseUrl).href; } catch { return null; } }
  _slug() { return (this._timeline?.composition.title ?? 'composition').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'composition'; }
  _emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}

if (typeof customElements !== 'undefined' && !customElements.get('qew-playground')) customElements.define('qew-playground', QewPlaygroundElement);
return { QewPlaygroundElement };
})();
})();
