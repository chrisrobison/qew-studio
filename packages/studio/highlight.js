// Qew syntax highlighting for Studio's source editor. `tokenizeLine` is pure (and tested); `attachHighlight` layers a
// coloured <pre> underneath the transparent textarea so the textarea stays the real, accessible editor.
// The word lists mirror the parser (core/parser.js); test/highlight.test.mjs checks they stay in step, and also checks
// the VS Code grammar in editors/vscode against them.
import { isTime } from '../core/time.js';

export const BLOCKS = ['at', 'every', 'after', 'with'];
export const CLIPS = ['video', 'audio', 'image', 'text'];
export const TOP = ['show', 'size', 'fps', 'duration', 'bpm', 'key', 'seed', 'track', 'pool', 'stop', 'fade', 'css', 'initial'];
export const OPTIONS = ['on', 'as', 'duration', 'volume', 'loop', 'fade', 'crossfade', 'position', 'size', 'width', 'height', 'color',
  'opacity', 'scale', 'rotation', 'animate', 'fit', 'from', 'rate', 'pan', 'curve', 'font', 'weight', 'italic', 'outline', 'scroll', 'class'];
export const CONSTANTS = ['center', 'top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right',
  'contain', 'cover', 'fill', 'linear', 'ease-in', 'ease-out', 'ease-in-out', 'equal-power', 'fixed', 'daily', 'per-airing', 'session', 'normal', 'bold'];
const MINOR = ['choose', 'layer', 'in', 'out', 'to', 'over', 'track'];

const sets = Object.fromEntries(Object.entries({ BLOCKS, CLIPS, TOP, OPTIONS, CONSTANTS, MINOR }).map(([k, v]) => [k, new Set(v)]));
const PIECE = /"(?:\\.|[^"\\])*"?|#(?=\s|$).*|\s+|[^\s"]+/g;
const NUM = /^-?(?:\d+\.?\d*|\.\d+)(?:%|px)?$/;
const UNIT = /^(?:ms|s|m|h|bars?)$/;

/** Split one source line into `{ c, s }` pieces (class and text) that concatenate back to the exact line.
 *  Classes: block, cmd, kw, opt, minor, str, comment, time, num, color, const, ref, name, err (a tab), or '' (plain). */
export function tokenizeLine(line) {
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
export function highlightHTML(text) {
  return text.split('\n').map(l => tokenizeLine(l).map(t => t.c ? `<span class="t-${t.c}">${esc(t.s)}</span>` : esc(t.s)).join('')).join('\n') + '\n';
}

/** Put a highlight layer under `ta` (the editor textarea) and keep it in step with typing, scrolling and `ta.value = …`. */
export function attachHighlight(ta) {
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
