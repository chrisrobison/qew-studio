// Qew Core: the linker. Pure and synchronous (no I/O). It takes a parsed document, whose `include`s have already been
// attached as parsed documents by the loader layer (packages/loader), and produces a plain document that the
// compiler understands:
//   * const / param / var resolved (types checked, cycles and undefined names reported with file and line),
//   * `sequence` and `use` expanded per instance, `display` expanded per included-module instance,
//   * `$ref` and `${ref}` substituted as *typed values in the token stream* (never as text before parsing),
//   * runtime variables kept as bindings (`bind` templates) with their initial values listed in `variables`,
//   * names, tracks, pools and media paths qualified by instance and by the file that declared them.
import { parseKeyframe, decimalLiteral } from './animation.js';
import { checkedVariableValue } from './variables.js';
import { QewError, fail } from './time.js';
import { buildClip, REF_TOKEN, INTERP, DEFAULT_TRACK } from './parser.js';
import { boundText } from './evaluator.js';

const TIME_RE = /^\d+(?:\.\d+)?(?:ms|s|m|h|bars?)$/;
const COLOR = /^#[0-9a-fA-F]{3,8}$/;
const MAX_DEPTH = 32;

/** The Qew type name of a resolved value. */
export function typeOf(v, tag) {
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
export function joinPath(dir, p) {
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
export function link(doc, { params = {} } = {}) {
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
