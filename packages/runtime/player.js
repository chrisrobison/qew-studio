// Qew Web Runtime: plays a normalized Qew timeline with plain HTML5 elements.
// Depends only on Qew Core's evaluator and the DOM. All timeline decisions come from evaluate(); this
// file only maps that state onto <video>/<audio>/<img>/<div> elements and keeps media in sync.
import { evaluate, mediaPosition } from '../core/evaluator.js';
import { copyVariableValue, variableDeclaration, checkedVariableValue } from '../core/variables.js';
import { clamp } from '../core/time.js';
import { WebAudioMixer } from './mixer.js';
import { boxSpec, textSpec, scrollX, textBaseCss } from './layout.js';

/** Clip source -> URL: an `assets` entry (full path, then file name) wins, otherwise the path resolves against baseUrl. */
export function resolveMediaUrl(src, { assets, baseUrl, baseURI } = {}) {
  if (assets) {
    const base = src.split('/').pop();
    if (assets[src]) return assets[src];
    if (assets[base]) return assets[base];
  }
  if (/^\s*javascript:/i.test(src)) return '';
  try { return new URL(src, baseUrl ?? baseURI ?? undefined).href; } catch { return src; }
}

export class QewPlayer {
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
