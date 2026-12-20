// Qew Web Runtime: layout shared by every way of drawing a clip. Pure functions of a Timeline IR clip and the
// composition size, in composition pixels; no DOM, no canvas. The live DOM player (player.js) turns the spec
// into CSS, and the canvas painter (painter.js, used for file renders and thumbnails) turns the same spec into
// rectangles and text runs, so both put the same thing in the same place.

import { POSITION_ANCHORS } from '../core/animation.js';
export const ANCHORS = POSITION_ANCHORS;
export const TEXT_DEFAULTS = { size: 48, color: '#ffffff', weight: 700 };
export const TEXT = { lineHeight: 1.1, maxWidth: 0.9, fallback: 'system-ui, sans-serif', shadow: { x: 0, y: 2, blur: 14, color: 'rgba(0,0,0,.55)' } };
const MARGIN = 0.03; // of the shorter side: where an edge anchor (0% or 100%) sits relative to the frame edge

/**
 * Where and how big a visual clip is.
 *  - full-frame (video/image with no width/height): { full: true, rect, fit, objectPosition: [x%, y%] | null }
 *  - otherwise: { full: false, anchor: {x, y} px, origin: [x%, y%] (the point of the box that sits on the anchor),
 *                 width, height (px, null = automatic), fit, align }
 */
export function boxSpec(clip, { width: W, height: H }, position = null) {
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
export function textSpec(clip, { width: W }) {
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
export function wrapPlan(text, maxWidth, measure) {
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
export const scrollX = (pxPerSecond, { width: W }, t) => W - pxPerSecond * t;

/** Zero-specificity defaults for text clips that carry a class, so the stylesheet's own rules always win over them. */
export const textBaseCss = () => `:where(.qew-text){font-size:${TEXT_DEFAULTS.size}px;color:${TEXT_DEFAULTS.color};font-weight:${TEXT_DEFAULTS.weight};font-style:normal;font-family:${TEXT.fallback};text-shadow:${TEXT.shadow.x}px ${TEXT.shadow.y}px ${TEXT.shadow.blur}px ${TEXT.shadow.color}}`;

/** Anchor used by both renderers for scale and rotation. Position animation never changes the box origin. */
export function transformPivot(spec, clip, composition, localTime) {
  if (spec.full) return { x: spec.rect.x + spec.rect.w / 2, y: spec.rect.y + spec.rect.h / 2 };
  return { x: clip.props.scroll ? scrollX(clip.props.scroll, composition, localTime) : spec.anchor.x, y: spec.anchor.y };
}
