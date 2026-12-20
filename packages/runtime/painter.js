// Qew Web Runtime: canvas painter. Draws one frame of a timeline onto a <canvas> using the same evaluator
// (state at t) and the same layout spec (layout.js) as the live DOM player. This is the output path for file
// renders and thumbnails; viewing in the browser and in exported HTML still uses the DOM player.
//
// The painter only draws. Media loading, seeking and "is this video really at the right frame" stay with a hidden
// QewPlayer (see renderStill below); the painter borrows its <video>/<img> elements through `media(layerId)`.
import { evaluate } from '../core/evaluator.js';
import { QewPlayer } from './player.js';
import { boxSpec, textSpec, wrapPlan, scrollX, textBaseCss, transformPivot } from './layout.js';

/** Where a source of natural size iw x ih lands inside a box, like CSS object-fit / object-position. */
export function fitRect(fit, iw, ih, box, pos = [50, 50]) {
  let w = box.w, h = box.h;
  if (fit === 'contain' || fit === 'cover') {
    const k = (fit === 'contain' ? Math.min : Math.max)(box.w / iw, box.h / ih);
    w = iw * k; h = ih * k;
  } // 'fill' stretches
  return { x: box.x + (box.w - w) * pos[0] / 100, y: box.y + (box.h - h) * pos[1] / 100, w, h };
}

const natural = el => el.videoWidth ? [el.videoWidth, el.videoHeight] : el.naturalWidth ? [el.naturalWidth, el.naturalHeight] : [0, 0];

export class CanvasPainter {
  /**
   * @param {object} timeline  compiled timeline
   * @param {object} [o]
   * @param {HTMLCanvasElement|OffscreenCanvas} [o.canvas]  target (default: a new canvas of the composition size)
   * @param {Document} [o.document]
   */
  constructor(timeline, { canvas, document: doc = globalThis.document } = {}) {
    this.timeline = timeline; this.doc = doc; this.probes = new Map();
    const { width, height } = timeline.composition;
    const make = () => canvas?.constructor?.name === 'OffscreenCanvas' ? new OffscreenCanvas(width, height) : doc.createElement('canvas');
    this.canvas = canvas ?? make(); this.canvas.width = width; this.canvas.height = height;
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.layer = make(); this.layer.width = width; this.layer.height = height; // text is composed here, then blended with the clip's opacity
    this.lctx = this.layer.getContext('2d');
    this.clips = new Map(timeline.clips.map(c => [c.id, c]));
  }

  /** Paint the state at time t. `media(layerId)` returns the element showing a video/image layer. */
  paint(t, media, context = {}) {
    const { width: W, height: H } = this.timeline.composition, ctx = this.ctx;
    ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    for (const layer of evaluate(this.timeline, t, context).layers) { // paint order: track layer, then start time
      if (layer.type === 'audio' || layer.opacity <= 0) continue;
      const clip = this.clips.get(layer.id);
      if (layer.type === 'text') this._text(clip, layer);
      else { const el = media(layer.id); if (el) this._media(clip, layer, el); }
    }
    ctx.globalAlpha = 1;
    return this.canvas;
  }

  _media(clip, layer, el) {
    const [iw, ih] = natural(el); if (!iw) return; // not decoded (missing file): leave the layer out, like the DOM player
    const spec = boxSpec(clip, this.timeline.composition, layer.motion?.position), ctx = this.ctx;
    let box, pos;
    if (spec.full) { box = spec.rect; pos = spec.objectPosition ?? [50, 50]; }
    else {
      let w = spec.width, h = spec.height;
      if (w == null) w = h * iw / ih; else if (h == null) h = w * ih / iw; // automatic side keeps the aspect ratio
      box = { x: spec.anchor.x - w * spec.origin[0] / 100, y: spec.anchor.y - h * spec.origin[1] / 100, w, h }; pos = [50, 50];
    }
    const r = fitRect(spec.fit, iw, ih, box, pos);
    ctx.save(); this._transform(spec, clip, layer); ctx.globalAlpha = layer.opacity;
    ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
    ctx.drawImage(el, r.x, r.y, r.w, r.h);
    ctx.restore();
  }

  _transform(spec, clip, layer) {
    const pivot = transformPivot(spec, clip, this.timeline.composition, layer.localTime), ctx = this.ctx;
    ctx.translate(pivot.x, pivot.y); ctx.rotate((layer.motion?.rotation ?? clip.props.rotation ?? 0) * Math.PI / 180);
    const scale = layer.motion?.scale ?? clip.props.scale ?? 1; ctx.scale(scale, scale); ctx.translate(-pivot.x, -pivot.y);
  }

  /** What the page's stylesheet gives a classed text clip: measured on a hidden element, so file renders honour `class` too. */
  _classStyle(clip) {
    let r = this.probes.get(clip.class);
    if (r) return r;
    const d = this.doc, cs0 = d?.defaultView?.getComputedStyle;
    if (!d?.body || !cs0) return null;
    if (!this.baseStyle) { this.baseStyle = d.createElement('style'); this.baseStyle.textContent = textBaseCss(); d.head.append(this.baseStyle); }
    const el = d.createElement('div');
    el.className = `qew-text ${clip.class}`; el.textContent = 'x';
    el.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden';
    d.body.append(el);
    const cs = d.defaultView.getComputedStyle(el), sh = /^(.*?)\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px$/.exec(cs.textShadow);
    const stroke = parseFloat(cs.webkitTextStrokeWidth) || 0;
    r = { size: parseFloat(cs.fontSize), color: cs.color, weight: +cs.fontWeight || 400, italic: cs.fontStyle === 'italic', family: cs.fontFamily,
      shadow: sh ? { color: sh[1], x: +sh[2], y: +sh[3], blur: +sh[4] } : null, outline: stroke > 0 ? { color: cs.webkitTextStrokeColor, width: stroke / 2 } : null };
    el.remove();
    this.probes.set(clip.class, r);
    return r;
  }

  _text(clip, layer) {
    const comp = this.timeline.composition, spec = boxSpec(clip, comp, layer.motion?.position), t = textSpec(clip, comp), c = this.lctx;
    if (clip.class) {
      const css = this._classStyle(clip);
      if (css) for (const k of ['size', 'color', 'weight', 'italic', 'family']) if (!clip.set.includes(k === 'family' ? 'font' : k)) t[k] = css[k];
      if (css && !clip.set.includes('outline')) { t.outline = css.outline; t.shadow = css.outline ? null : css.shadow; }
    }
    c.clearRect(0, 0, this.layer.width, this.layer.height);
    c.font = `${t.italic ? 'italic ' : ''}${t.weight} ${t.size}px ${t.family}`;
    c.textBaseline = 'alphabetic'; c.textAlign = t.align === 'center' ? 'center' : t.align;
    const plan = wrapPlan(layer.text, t.maxWidth, s => c.measureText(s).width);
    const lh = t.size * t.lineHeight, m = c.measureText('Mg');
    // the browser's text layout rounds font ascent/descent to whole pixels before centring the line box
    const asc = Math.round(m.fontBoundingBoxAscent ?? t.size * 0.9), desc = Math.round(m.fontBoundingBoxDescent ?? t.size * 0.25);
    const w = plan.width, h = plan.lines.length * lh;
    const left = t.scroll ? scrollX(t.scroll, comp, layer.localTime) : spec.anchor.x - w * spec.origin[0] / 100, top = spec.anchor.y - h * spec.origin[1] / 100;
    const x = t.align === 'left' ? left : t.align === 'right' ? left + w : left + w / 2;
    // Render all glyphs before transforming, including text initially outside the frame.
    const ink = Math.max(w, ...plan.lines.map(line => c.measureText(line).width));
    const pad = Math.ceil(t.size + (t.outline?.width ?? 0) * 2 + (t.shadow?.blur ?? 0) * 2);
    const tileLeft = Math.floor(Math.min(left, x - ink) - pad), tileTop = Math.floor(top - pad);
    this.layer.width = Math.ceil(Math.max(left + w, x + ink) - tileLeft + pad);
    this.layer.height = Math.ceil(h + pad * 2 + 2);
    c.font = `${t.italic ? 'italic ' : ''}${t.weight} ${t.size}px ${t.family}`;
    c.textBaseline = 'alphabetic'; c.textAlign = t.align === 'center' ? 'center' : t.align;
    if (t.outline) { c.lineWidth = t.outline.width * 2; c.lineJoin = 'miter'; c.miterLimit = 4; c.strokeStyle = t.outline.color; } // like -webkit-text-stroke + paint-order: stroke fill
    // Baselines follow CSS: each line box top is snapped to a whole pixel, the half-leading around the font's
    // (rounded) ascent/descent is floored, and the glyphs sit on that integer baseline.
    const baseline = i => Math.round(top + i * lh) + Math.floor((lh - (asc + desc)) / 2) + asc;
    if (t.outline) plan.lines.forEach((line, i) => c.strokeText(line, x - tileLeft, baseline(i) - tileTop));
    c.fillStyle = t.color;
    if (t.shadow) { c.shadowOffsetX = t.shadow.x; c.shadowOffsetY = t.shadow.y; c.shadowBlur = t.shadow.blur; c.shadowColor = t.shadow.color; }
    plan.lines.forEach((line, i) => c.fillText(line, x - tileLeft, baseline(i) - tileTop));
    c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetX = c.shadowOffsetY = 0;
    this.ctx.save(); this._transform(spec, clip, layer); this.ctx.globalAlpha = layer.opacity; this.ctx.drawImage(this.layer, tileLeft, tileTop); this.ctx.restore();
  }
}

/**
 * A hidden QewPlayer plus a painter: the pair every browser-side render uses. `frame(t)` waits until the media is
 * really at time t, then paints and returns the canvas. Call `destroy()` when done.
 */
export function createFrameSource(timeline, { baseUrl, assets, document: doc = globalThis.document, canvas, timeout } = {}) {
  const host = doc.createElement('div');
  Object.assign(host.style, { position: 'fixed', left: '-10000px', top: '0', width: '320px', height: '180px', overflow: 'hidden', pointerEvents: 'none' }); // off-screen but laid out, so videos decode
  doc.body.append(host);
  const player = new QewPlayer(host, timeline, { raf: null, baseUrl, assets, audio: false });
  const painter = new CanvasPainter(timeline, { canvas, document: doc });
  return {
    player, painter, canvas: painter.canvas,
    async frame(t) { await player.renderAt(t, { paint: false, timeout }); return painter.paint(player.currentTime, id => player.mediaElement(id), { variables: player.variables }); },
    destroy() { player.destroy(); host.remove(); },
  };
}

/** One frame as an image Blob ('image/png' or 'image/jpeg'). */
export async function renderStill(timeline, t, { type = 'image/png', quality = 0.92, ...o } = {}) {
  const src = createFrameSource(timeline, o);
  try {
    const canvas = await src.frame(t);
    return await new Promise((ok, no) => canvas.toBlob ? canvas.toBlob(b => b ? ok(b) : no(new Error('could not encode the frame')), type, quality) : canvas.convertToBlob({ type, quality }).then(ok, no));
  } finally { src.destroy(); }
}
