// <qew-player>: a standards-based custom element around the shared Qew renderer (player.js).
//
//   <script type="module" src="qew-player.js"></script>
//   <qew-player src="show.qew" controls autoplay loop muted></qew-player>
//   <qew-player controls><script type="text/qew"> ... </script></qew-player>
//   <qew-player controls><script type="application/qew-timeline+json"> {compiled timeline} </script></qew-player>
//   (optional <script type="application/qew-assets+json"> {"media/a.mp4": "data:...|url"} </script> maps paths to URLs)
//
// Also usable with a precompiled timeline: `el.timeline = compileTimeline(src)` or `el.load(timeline)`.
import { QewPlayer } from './player.js';

/*@source-start*/
// Compiling Qew source needs the parser. Exported presentations omit this block (they ship compiled
// timelines only), so the parser is imported lazily and never loaded when a timeline is supplied.
async function compileSource(text, base) {
  const { compileProject, fetchReader } = await import('../loader/loader.js');
  return (await compileProject({ name: new URL(base).pathname.split('/').pop() || 'main.qew', text }, { read: fetchReader(base) })).timeline;
}
/*@source-end*/

const CSS = `
:host{display:block;position:relative;background:#000;color:#fff;font:13px system-ui,sans-serif;max-width:100%}
:host([hidden]){display:none}
.frame{position:relative;width:100%}
.stage{width:100%}
.overlay{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:16px;background:rgba(0,0,0,.55);cursor:pointer;z-index:5}
.overlay[hidden]{display:none}
.overlay.error{background:rgba(60,0,0,.85);cursor:default;white-space:pre-wrap;font-family:ui-monospace,monospace}
.overlay .big{font-size:40px;line-height:1}
.bar{position:absolute;left:0;right:0;bottom:0;display:none;align-items:center;gap:10px;padding:8px 12px;background:linear-gradient(transparent,rgba(0,0,0,.75));z-index:6}
:host([controls]) .bar{display:flex}
.bar button{background:none;border:0;color:#fff;font-size:18px;cursor:pointer;width:28px;padding:0}
.bar input{flex:1;accent-color:#e7b958}
.bar span{font-variant-numeric:tabular-nums;font-size:12px;min-width:92px;text-align:right}
/* autohide (opt-in, needs controls): hidden until playback starts or the pointer moves, fades while playing and idle */
:host([autohide]) .bar{opacity:0;pointer-events:none;transition:opacity .4s ease}
:host([autohide]) .frame.show .bar,:host([autohide]) .bar:focus-within{opacity:1;pointer-events:auto}
@media (prefers-reduced-motion:reduce){:host([autohide]) .bar{transition:none}}
`;
const fmt = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const dedent = t => {
  const lines = t.replace(/^\s*\n/, '').replace(/\s+$/, '').split('\n');
  const ind = Math.min(...lines.filter(l => l.trim()).map(l => l.match(/^ */)[0].length));
  return lines.map(l => l.slice(Number.isFinite(ind) ? ind : 0)).join('\n');
};

export class QewPlayerElement extends HTMLElement {
  static observedAttributes = ['src', 'controls', 'loop', 'muted', 'autohide'];

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style><div class="frame" part="frame"><div class="stage"></div>
      <div class="overlay" hidden></div>
      <div class="bar" part="controls"><button type="button" class="pp" aria-label="Play">▶</button><input type="range" class="seek" min="0" max="1" step="0.01" value="0" aria-label="Seek"><span class="time">0:00.0 / 0:00.0</span></div></div>`;
    this._stage = root.querySelector('.stage'); this._overlay = root.querySelector('.overlay');
    this._pp = root.querySelector('.pp'); this._seek = root.querySelector('.seek'); this._time = root.querySelector('.time');
    this._timeline = null; this._assets = null; this._baseUrl = null; this._player = null; this._gen = 0; this._blobs = [];
    this._frame = root.querySelector('.frame'); this._bar = root.querySelector('.bar');
    const reveal = () => this._ahReveal();
    this._frame.addEventListener('pointermove', reveal); this._frame.addEventListener('pointerdown', reveal);
    this._frame.addEventListener('pointerleave', () => { clearTimeout(this._ahTimer); this._ahTimer = setTimeout(() => this._ahHide(), 400); });
    this._bar.addEventListener('focusin', reveal);
    this._bar.addEventListener('focusout', () => { clearTimeout(this._ahTimer); this._ahTimer = setTimeout(() => this._ahHide(), this._ahMs()); });
    this._pp.addEventListener('click', () => (this.paused ? this.play() : this.pause()));
    this._seek.addEventListener('input', () => this.seek(+this._seek.value));
    this._overlay.addEventListener('click', () => { if (!this._overlay.classList.contains('error')) { this._hideOverlay(); this.play(); } });
  }

  // --- element lifecycle ---------------------------------------------------------------------
  connectedCallback() {
    this._connected = true;
    const start = () => { if (this._connected && !this._player && !this._loading) this._autoload(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else queueMicrotask(start);
  }
  disconnectedCallback() { this._connected = false; this._gen++; this._teardown(); }
  attributeChangedCallback(name, old, val) {
    if (old === val) return;
    if (name === 'src' && this._connected) this.load(val).catch(() => {});
    if (name === 'muted') this._player?.setMuted(this.muted);
    if (name === 'loop') { /* read at 'ended' */ }
    if (name === 'autohide') { clearTimeout(this._ahTimer); this._ahPlayed = false; this._ahSeen = false; this._frame.classList.remove('show'); this._updateUi(); }
  }

  _autoload() {
    const src = this.getAttribute('src');
    const inline = this.querySelector('script[type="text/qew"]');
    const json = this.querySelector('script[type="application/qew-timeline+json"]');
    const assetTag = this.querySelector('script[type="application/qew-assets+json"]');
    if (assetTag && !this._assets) this._assets = JSON.parse(assetTag.textContent);
    let job;
    if (this._timeline) job = this.load(this._timeline);
    else if (src) job = this.load(src);
    else if (inline) job = this.load({ source: dedent(inline.textContent) });
    else if (json) job = this.load(JSON.parse(json.textContent));
    job?.catch(() => {}); // failures are reported through the 'error' event
  }

  // --- public API ------------------------------------------------------------------------------
  get src() { return this.getAttribute('src'); } set src(v) { v == null ? this.removeAttribute('src') : this.setAttribute('src', v); }
  get controls() { return this.hasAttribute('controls'); } set controls(v) { this.toggleAttribute('controls', !!v); }
  /** Opt-in (with `controls`): the bar stays hidden until playback starts or the pointer moves, fades out after a few idle seconds
   *  while playing (`autohide="3000"` sets the delay in ms; default 2000), returns on pointer movement or keyboard focus, and stays up while paused. */
  get autohide() { return this.hasAttribute('autohide'); } set autohide(v) { this.toggleAttribute('autohide', !!v); }
  get autoplay() { return this.hasAttribute('autoplay'); } set autoplay(v) { this.toggleAttribute('autoplay', !!v); }
  get loop() { return this.hasAttribute('loop'); } set loop(v) { this.toggleAttribute('loop', !!v); }
  /** The underlying QewPlayer (renderer), or null before a timeline is loaded. Used by the offline renderer. */
  get player() { return this._player; }
  get webaudio() { return this.hasAttribute('webaudio'); } set webaudio(v) { this.toggleAttribute('webaudio', !!v); }
  get muted() { return this.hasAttribute('muted'); } set muted(v) { this.toggleAttribute('muted', !!v); }
  get currentTime() { return this._player?.currentTime ?? 0; } set currentTime(t) { this.seek(t); }
  get duration() { return this._timeline?.composition.duration ?? 0; }
  get paused() { return !this._player?.playing; }
  get ended() { return !!this._player?.ended; }
  get volume() { return this._player?.volume ?? 1; } set volume(v) { this._player?.setVolume(v); this._vol = v; }
  /** The compiled timeline (see SPEC.md). Setting it loads it directly, with no parsing. */
  get timeline() { return this._timeline; } set timeline(tl) { tl ? this.load(tl).catch(() => {}) : this._teardown(); }
  /** Map of media path -> URL (blob:, data: or http) that overrides normal path resolution. */
  get assets() { return this._assets; } set assets(a) { this._assets = a; }
  /** Base URL for relative media paths when a timeline is supplied directly. */
  get baseUrl() { return this._baseUrl; } set baseUrl(u) { this._baseUrl = u; }

  /**
   * load(url) | load({source}) | load(timeline). Resolves once the timeline is ready.
   * Relative media paths resolve against the .qew URL, or the document base for inline source.
   */
  async load(input) {
    const gen = ++this._gen; this._loading = true;
    this._showMessage('Loading…', false);
    try {
      let timeline, base = this._baseUrl ?? document.baseURI;
      if (typeof input === 'string') {
        const url = new URL(input, document.baseURI);
        const res = await fetch(url);
        if (!res.ok) throw Object.assign(new Error(`Could not load ${url.href} (${res.status})`), { fatal: true });
        const text = await res.text();
        if (gen !== this._gen) return;
        base = res.url || url.href; timeline = await compileSource(text, base);
      } else if (input && typeof input.source === 'string') {
        timeline = await compileSource(input.source, base);
      } else timeline = input;
      if (gen !== this._gen) return;
      if (timeline?.format !== 'qew-timeline' && timeline?.format !== 'cue-timeline') throw new Error('Not a Qew timeline (expected format "qew-timeline")'); // "cue-timeline" is what versions up to 0.4 wrote, before the rename
      if (!/^0\.[2-5]/.test(String(timeline.version))) throw new Error(`Unsupported timeline version ${timeline.version}`);
      const fresh = await this._resolveAssets(this._assets);
      if (gen !== this._gen) { fresh.urls.forEach(u => URL.revokeObjectURL(u)); return; }
      this._teardown(); // releases the previous load's blob URLs, so adopt ours afterwards
      this._blobs = fresh.urls; const assets = fresh.map;
      this._timeline = timeline;
      this._mount(timeline, base, assets);
      this._hideOverlay();
      this._updateUi();
      this.dispatchEvent(new CustomEvent('ready', { detail: { duration: this.duration, warnings: timeline.warnings } }));
      if (this.autoplay) this.play().catch(() => {});
    } catch (err) {
      if (gen === this._gen) this._fail(err);
      throw err;
    } finally { if (gen === this._gen) this._loading = false; }
  }

  /** Live variables are scoped to this player and reset when another timeline is loaded. */
  set(name, value) { if (!this._player) throw new Error('Load a timeline before setting variables'); this._player.set(name, value); return this; }
  get(name) { if (!this._player) throw new Error('Load a timeline before reading variables'); return this._player.get(name); }
  get variables() { return this._player?.variables ?? {}; }

  async play() { if (this._player) await this._player.play(); }
  pause() { this._player?.pause(); }
  seek(t) { this._player?.seek(t); this._updateUi(); }

  // --- internals -------------------------------------------------------------------------------
  _mount(timeline, base, assets) {
    const p = this._player = new QewPlayer(this._stage, timeline, { baseUrl: base, assets, webAudio: this.hasAttribute('webaudio') });
    p.setMuted(this.muted); if (this._vol != null) p.setVolume(this._vol);
    const fwd = type => p.on(type, d => { this._updateUi(); this.dispatchEvent(new CustomEvent(type, { detail: d })); });
    ['play', 'pause', 'seeked', 'timeupdate', 'stalled', 'resumed', 'variablechange'].forEach(fwd);
    this._stalled = false; p.on('stalled', () => { this._stalled = true; }); p.on('resumed', () => { this._stalled = false; });
    p.on('ended', d => {
      this._updateUi();
      this.dispatchEvent(new CustomEvent('ended', { detail: d }));
      if (this.loop) { p.seek(0); p.play(); }
    });
    p.on('mediaerror', d => this.dispatchEvent(new CustomEvent('error', { detail: { message: `Could not load media '${d.source}'${d.line ? ` (line ${d.line})` : ''}`, line: d.line, fatal: false } })));
    p.on('autoplayblocked', () => {
      p.pause();
      this._overlay.className = 'overlay'; this._overlay.hidden = false;
      this._overlay.innerHTML = '<span class="big">▶</span>';
      this._overlay.title = 'The browser blocked autoplay; click to play';
      this.dispatchEvent(new CustomEvent('autoplayblocked'));
    });
    this._seek.max = timeline.composition.duration;
  }

  async _resolveAssets(assets) {
    const map = assets ? {} : undefined, urls = [];
    for (const [k, v] of Object.entries(assets ?? {})) {
      if (/^data:/.test(v)) { // data URLs seek poorly in media elements; use blob URLs
        const url = URL.createObjectURL(await (await fetch(v)).blob());
        urls.push(url); map[k] = url;
      } else map[k] = v;
    }
    return { map, urls };
  }

  _teardown() {
    this._player?.destroy(); this._player = null;
    for (const u of this._blobs) URL.revokeObjectURL(u);
    this._blobs = [];
  }
  _fail(err) {
    this._showMessage(err.message, true);
    this.dispatchEvent(new CustomEvent('error', { detail: { message: err.message, line: err.line ?? null, file: err.file ?? null, fatal: true } }));
  }
  _showMessage(text, isError) {
    this._overlay.className = isError ? 'overlay error' : 'overlay'; this._overlay.hidden = false;
    this._overlay.textContent = text;
  }
  _hideOverlay() { this._overlay.hidden = true; }
  _updateUi() {
    if (!this._player) return;
    this._pp.textContent = this.paused ? '▶' : '❚❚';
    this._seek.value = this.currentTime;
    this._time.textContent = `${fmt(this.currentTime)} / ${fmt(this.duration)}`;
    this._ahSync();
  }
  // --- autohide --------------------------------------------------------------------------------
  _ahMs() { const n = parseInt(this.getAttribute('autohide'), 10); return n > 0 ? n : 2000; }
  _ahCanHide() { return !this.paused && !this._stalled && !this._bar.matches(':focus-within'); }
  _ahHide() { if (this.autohide && this._ahCanHide()) this._frame.classList.remove('show'); }
  _ahReveal() {
    if (!this.autohide) return;
    this._ahSeen = true; this._frame.classList.add('show');
    clearTimeout(this._ahTimer);
    if (this._ahCanHide()) this._ahTimer = setTimeout(() => this._ahHide(), this._ahMs());
  }
  /** Follow playback state: show when playback starts, and keep the bar up while paused, stalled or ended. */
  _ahSync() {
    if (!this.autohide) return;
    if (!this.paused && !this._stalled) { if (!this._ahPlayed) { this._ahPlayed = true; this._ahReveal(); } }
    else { this._ahPlayed = false; if (this._ahSeen) { clearTimeout(this._ahTimer); this._frame.classList.add('show'); } }
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('qew-player')) customElements.define('qew-player', QewPlayerElement);
