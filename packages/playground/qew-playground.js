// <qew-playground>: an embeddable, self-contained Qew editor + live preview + compact timeline.
//
//   <script type="module" src="qew-playground.js"></script>
//   <qew-playground src="show.qew" editable show-timeline autoplay></qew-playground>
//   <qew-playground editable show-source><script type="text/qew"> ... </script></qew-playground>
//
// It reuses the real compiler (core/timeline.js) and the real renderer (runtime/player.js); there is no second engine.
// See README.md in this folder for the full attribute, property, method and event reference.
import { compileTimeline } from '../core/timeline.js';
import { parse } from '../core/parser.js';
import { compileProject, fetchReader } from '../loader/loader.js';
import { QewPlayer } from '../runtime/player.js';
import { tokenizeLine } from '../studio/highlight.js';
import { createTimelineView, TL_CSS } from './timeline-view.js';
import { encodeSource, decodeSource, buildFragment, parseFragment, putHandoff, externalMedia, MAX_FRAGMENT } from './share.js';
import { applyExperiment } from './experiments.js';
import { fromError, fromWarning, where } from './diagnostics.js';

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
const STUDIO_URL = /*@studio*/new URL('../studio/index.html', import.meta.url).href/*@end*/;
const NO_MEDIA = 'data:,';

export class QewPlaygroundElement extends HTMLElement {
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
