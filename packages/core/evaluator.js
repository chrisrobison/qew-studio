// Qew Core: deterministic evaluation of a normalized timeline at time t. Pure; no state, no clock.
import { animatedProps } from './animation.js';
import { clamp } from './time.js';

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
export function clipLevels(clip, t, props = animatedProps(clip, t - clip.start)) {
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
export function evaluate(timeline, t, context = {}) {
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
export function mediaPosition(props, localTime, mediaDuration) {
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
export function boundText(parts, get) {
  return parts.map(p => {
    if (typeof p === 'string') return p;
    let v = get(p.var);
    for (const seg of p.path ?? []) v = v?.[seg];
    return v == null ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? '' : String(v);
  }).join('');
}
