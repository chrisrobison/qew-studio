// Pure clip-local animation. Incoming-keyframe easing and endpoint holds make every seek
// a function of time, with no accumulated transforms or browser animation clocks.
import { seconds, isTime, fail } from './time.js';

export const ANIMATABLE = ['position', 'scale', 'rotation', 'opacity'];
export const EASINGS = ['linear', 'ease-in', 'ease-out', 'ease-in-out'];
export const POSITION_ANCHORS = {
  center: [50, 50, 'center'], top: [50, 0, 'center'], bottom: [50, 100, 'center'], left: [0, 50, 'left'], right: [100, 50, 'right'],
  'top-left': [0, 0, 'left'], 'top-right': [100, 0, 'right'], 'bottom-left': [0, 100, 'left'], 'bottom-right': [100, 100, 'right'],
};
const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/;
const PERCENT = /^(-?(?:\d+\.?\d*|\.\d+))%$/;
export const isAnimationTime = token => typeof token === 'string' && isTime(token.replace(/^-/, ''));
export const animationSeconds = (token, bpm) => (token.startsWith('-') ? -1 : 1) * seconds(token.replace(/^-/, ''), bpm);

/** Parse a resolved frame; references are resolved by the ordinary typed linker first. */
export function parseKeyframe(property, words, line) {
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
export function easeProgress(value, easing = 'linear') {
  const t = Math.max(0, Math.min(1, value));
  if (easing === 'ease-in') return t * t;
  if (easing === 'ease-out') return 1 - (1 - t) ** 2;
  if (easing === 'ease-in-out') return t < .5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2;
  return t;
}
export function sampleKeyframes(frames, time) {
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
export function animatedProps(clip, localTime) {
  if (!clip.animations?.length) return clip.props;
  const props = { ...clip.props };
  for (const animation of clip.animations) props[animation.property] = sampleKeyframes(animation.keyframes, localTime);
  return props;
}

// Decimal literals keep tiny/sub-millisecond keys valid (the language does not use exponent notation).
export const decimalLiteral = value => {
  const text = String(value); if (!text.includes('e')) return text;
  const [mantissa, exponent] = text.split('e'), sign = mantissa.startsWith('-') ? '-' : '';
  const unsigned = mantissa.replace(/^-/, ''), digits = unsigned.replace('.', '');
  const point = (unsigned.includes('.') ? unsigned.indexOf('.') : unsigned.length) + Number(exponent);
  return sign + (point <= 0 ? '0.' + '0'.repeat(-point) + digits : point >= digits.length ? digits + '0'.repeat(point - digits.length) : digits.slice(0,point) + '.' + digits.slice(point));
};
