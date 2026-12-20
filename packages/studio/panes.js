// Workspace preferences stay separate from project source and undo history.
const KEY = 'qew-studio-panes-v1';
const DEFAULTS = { source: .38, sourceHeight: 320, preview: .48, inspector: 290, inspectorHeight: 160, collapsed: false };
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function setupPanes() {
  const $ = selector => document.querySelector(selector);
  const layout = $('.layout'), main = $('main'), source = $('#source-pane'), toggle = $('#toggle-source');
  const stacked = matchMedia('(max-width:950px)'), narrow = matchMedia('(max-width:600px)');
  const state = { ...DEFAULTS };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    for (const key of ['source', 'sourceHeight', 'preview', 'inspector', 'inspectorHeight']) if (Number.isFinite(saved?.[key])) state[key] = saved[key];
    if (typeof saved?.collapsed === 'boolean') state.collapsed = saved.collapsed;
  } catch { /* Storage can be unavailable; resizing still works. */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* Browser-only preferences. */ } };
  const separators = { source: $('#source-divider'), preview: $('#preview-divider'), inspector: $('#inspector-divider') };
  const vertical = kind => kind === 'preview' || (kind === 'source' && stacked.matches) || (kind === 'inspector' && narrow.matches);
  function limits(kind) {
    if (kind === 'source') return stacked.matches ? [180, Math.max(320, innerHeight * .75)] : [240, Math.max(240, layout.clientWidth - 420)];
    if (kind === 'inspector' && narrow.matches) return [80, Math.max(80, Math.min($('.tlwrap').clientHeight * .6, $('.tlwrap').clientHeight - 126))];
    if (kind === 'inspector') return [180, Math.max(180, Math.min($('.tlwrap').clientWidth * .6, $('.tlwrap').clientWidth - 160))];
    const timelineHead = $('#timeline-pane').clientHeight - $('.tlwrap').clientHeight;
    const previewHead = $('#preview-pane').clientHeight - $('.previewwrap').clientHeight;
    const min = Math.max(160, previewHead + 60);
    let max = Math.max(min, main.clientHeight - $('#detail').offsetHeight - 6 - timelineHead - 100);
    if (narrow.matches) max = Math.min(max, Math.max(min, innerHeight * .45));
    return [min, max];
  }
  function size(kind) {
    if (kind === 'source') return stacked.matches ? state.sourceHeight : state.source * layout.clientWidth;
    return kind === 'preview' ? state.preview * main.clientHeight : narrow.matches ? state.inspectorHeight : state.inspector;
  }
  function sync() {
    for (const kind of Object.keys(separators)) {
      const [min, max] = limits(kind), value = clamp(size(kind), min, max), handle = separators[kind];
      if (kind === 'source') {
        layout.style.setProperty('--source-size', `${value}px`);
        layout.style.setProperty('--source-height', `${value}px`);
      } else main.style.setProperty(kind === 'preview' ? '--preview-size' : narrow.matches ? '--inspector-height' : '--inspector-size', `${value}px`);
      handle.setAttribute('aria-orientation', vertical(kind) ? 'horizontal' : 'vertical');
      handle.setAttribute('aria-valuemin', Math.round(min)); handle.setAttribute('aria-valuemax', Math.round(max));
      handle.setAttribute('aria-valuenow', Math.round(value)); handle.setAttribute('aria-valuetext', `${Math.round(value)} pixels`);
    }
    layout.classList.toggle('source-collapsed', state.collapsed);
    source.hidden = separators.source.hidden = state.collapsed;
    toggle.setAttribute('aria-expanded', String(!state.collapsed));
    toggle.textContent = state.collapsed ? 'Show sidebar' : 'Hide sidebar';
    toggle.title = state.collapsed ? 'Show the source, live controls and library sidebar' : 'Collapse the source, live controls and library sidebar';
  }
  function setSize(kind, value) {
    const [min, max] = limits(kind); value = clamp(value, min, max);
    if (kind === 'source') {
      if (stacked.matches) state.sourceHeight = value; else state.source = value / layout.clientWidth;
    } else if (kind === 'preview') state.preview = value / main.clientHeight;
    else if (narrow.matches) state.inspectorHeight = value;
    else state.inspector = value;
    sync();
  }
  function showSource() { if (state.collapsed) { state.collapsed = false; sync(); save(); } }
  toggle.onclick = () => { state.collapsed = !state.collapsed; sync(); save(); };
  for (const [kind, handle] of Object.entries(separators)) {
    handle.ondblclick = () => {
      if (kind === 'source') { state.source = DEFAULTS.source; state.sourceHeight = DEFAULTS.sourceHeight; }
      else if (kind === 'inspector') { state.inspector = DEFAULTS.inspector; state.inspectorHeight = DEFAULTS.inspectorHeight; }
      else state[kind] = DEFAULTS[kind];
      sync(); save();
    };
    handle.onkeydown = event => {
      const keys = vertical(kind) ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
      if (![...keys, 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const [min, max] = limits(kind), step = event.shiftKey ? 40 : 10;
      const direction = (event.key === keys[0] ? -1 : 1) * (kind === 'inspector' ? -1 : 1);
      setSize(kind, event.key === 'Home' ? min : event.key === 'End' ? max : clamp(size(kind), min, max) + direction * step);
      save();
    };
    handle.onpointerdown = event => {
      if (event.button !== 0) return;
      event.preventDefault(); handle.focus(); handle.setPointerCapture(event.pointerId);
      const before = { ...state }, start = vertical(kind) ? event.clientY : event.clientX, initial = clamp(size(kind), ...limits(kind));
      const pointerId = event.pointerId;
      document.body.classList.add('resizing-panes');
      document.body.style.setProperty('--pane-cursor', vertical(kind) ? 'row-resize' : 'col-resize');
      handle.classList.add('active');
      const move = e => {
        if (e.pointerId !== pointerId) return;
        const delta = (vertical(kind) ? e.clientY : e.clientX) - start;
        setSize(kind, initial + delta * (kind === 'inspector' ? -1 : 1));
      };
      const finish = cancelled => {
        handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', cancel); handle.removeEventListener('lostpointercapture', cancel);
        removeEventListener('keydown', escape, true);
        if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
        handle.classList.remove('active'); document.body.classList.remove('resizing-panes'); document.body.style.removeProperty('--pane-cursor');
        if (cancelled) { Object.assign(state, before); sync(); } else save();
      };
      const up = e => { if (e.pointerId === pointerId) finish(false); };
      const cancel = () => finish(true);
      const escape = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(true); } };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', cancel); handle.addEventListener('lostpointercapture', cancel);
      addEventListener('keydown', escape, true);
    };
  }
  const observer = new ResizeObserver(sync);
  for (const pane of [layout, main, $('.tlwrap')]) observer.observe(pane);
  stacked.addEventListener('change', sync);
  narrow.addEventListener('change', sync);
  sync();
  return { showSource };
}
