// Live editing and named looks. The source compiler stays separate; only an explicit Make defaults
// action writes values into Qew source. State files contain data, never executable code.
import { copyVariableValue, withVariableValues } from '../core/variables.js';

const FORMAT = 'qew-live-states';
export const statesFileName = name => `${name.replace(/\.qew$/i, '')}.states.json`;
const validName = name => {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw new Error('Give the state a name of 1–80 characters');
  return name.trim();
};
export function readStateDocument(text) {
  const data = typeof text === 'string' ? JSON.parse(text) : text;
  if (data?.format !== FORMAT || data.version !== 1 || !Array.isArray(data.states)) throw new Error('Not a Qew live states file');
  const seen = new Set(), states = data.states.map(state => {
    if (!state || typeof state !== 'object') throw new Error('Each saved state needs a name and variable map');
    const name = validName(state.name);
    if (seen.has(name)) throw new Error(`Duplicate state '${name}'`);
    seen.add(name);
    if (!state.values || typeof state.values !== 'object' || Array.isArray(state.values)) throw new Error(`State '${name}' needs a variable map`);
    return { name, values: copyVariableValue(state.values) };
  });
  return { format: FORMAT, version: 1, project: typeof data.project === 'string' ? data.project : '', states };
}
export class LiveStates {
  constructor(id, storage = null) { this.id = id; this.storage = storage; this.states = new Map(); }
  get key() { return `qew-live-states:${this.id}`; }
  load() {
    try { const saved = this.storage?.getItem(this.key); if (saved) this.import(saved); } catch { return false; }
    return true;
  }
  save(name, values) { if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('A state needs a variable map'); name = validName(name); this.states.set(name, copyVariableValue(values)); return name; }
  get(name) { if (!this.states.has(name)) throw new Error('Select a saved state first'); return copyVariableValue(this.states.get(name)); }
  remove(name) { this.states.delete(name); }
  import(text) {
    const data = readStateDocument(text);
    for (const state of data.states) this.states.set(state.name, state.values);
    return data;
  }
  serialize() { return JSON.stringify({ format: FORMAT, version: 1, project: this.id, states: [...this.states].map(([name, values]) => ({ name, values })) }, null, 2) + '\n'; }
  persist() { try { if (!this.storage) return false; this.storage.setItem(this.key, this.serialize()); return true; } catch { return false; } }
}

const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (key === 'value') node.value = value;
    else node.setAttribute(key, value);
  }
  node.append(...children); return node;
};

export function createLiveControls({ root, getValues, onChange, onRestore, onReset, onMakeDefaults, onDownload }) {
  let timeline = null, book = null, signature = null;
  const controls = new Map(), invalid = new Set(), dirty = new Set();
  const status = el('div', { class: 'live-status', role: 'status', 'aria-live': 'polite' });
  const fields = el('div', { class: 'live-fields' });
  const select = el('select', { id: 'live-state', 'aria-label': 'Saved state' });
  const name = el('input', { id: 'live-state-name', type: 'text', maxlength: '80', placeholder: 'e.g. Breaking news', 'aria-label': 'State name' });
  const notify = (message, error = false) => { status.textContent = message; status.classList.toggle('error', error); };
  const run = async fn => { try { await fn(); } catch (err) { notify(err.message, true); } };
  const persistenceMessage = () => book.persist() ? 'State saved' : 'State saved for this session; download it or save the project to keep it';
  const updateStates = preferred => {
    const selected = preferred ?? select.value;
    select.replaceChildren(el('option', { value: '' }, 'Select a state…'));
    for (const key of book?.states.keys() ?? []) select.append(el('option', { value: key }, key));
    select.value = book?.states.has(selected) ? selected : '';
    for (const button of [restore, remove, defaults]) button.disabled = !timeline || !select.value;
    download.disabled = !book?.states.size;
    save.disabled = !timeline || !Object.keys(timeline.variables ?? {}).length;
  };
  const save = el('button', { type: 'button', id: 'live-state-save', onclick: () => run(() => {
    if (invalid.size || dirty.size) throw new Error('Finish valid field values before saving a state');
    const values = getValues(); withVariableValues(timeline, values);
    const key = book.save(name.value, values); updateStates(key); name.value = key; notify(persistenceMessage());
  }) }, 'Save state');
  const restore = el('button', { type: 'button', id: 'live-state-restore', onclick: () => run(() => {
    const values = book.get(select.value); withVariableValues(timeline, values);
    onRestore(values); sync(getValues(), true); notify(`Restored ${select.value}`);
  }) }, 'Restore');
  const remove = el('button', { type: 'button', id: 'live-state-delete', onclick: () => run(() => {
    book.remove(select.value); book.persist(); updateStates(); notify('State deleted');
  }) }, 'Delete');
  const defaults = el('button', { type: 'button', id: 'live-state-defaults', title: 'Write the selected state into the main Qew source', onclick: () => run(async () => {
    const key = select.value, values = book.get(key); withVariableValues(timeline, values);
    await onMakeDefaults(values); notify(`${key} is now the source default`);
  }) }, 'Make defaults');
  const download = el('button', { type: 'button', id: 'live-states-download', onclick: () => onDownload(book.serialize()) }, 'Download states');
  const input = el('input', { type: 'file', accept: '.json', hidden: '', id: 'live-states-file', onchange: () => run(async () => {
    if (!input.files[0]) return;
    book.import(await input.files[0].text()); input.value = ''; updateStates();
    book.persist(); notify('States imported; select one to restore');
  }) });
  select.onchange = () => { if (select.value) name.value = select.value; updateStates(); };
  root.append(el('p', { class: 'hint' }, 'Text updates as you type. Finish number and JSON fields to apply them. Reset uses the source defaults.'),
    el('button', { type: 'button', id: 'live-reset', onclick: () => run(() => { onReset(); sync(getValues(), true); notify('Live values reset to source defaults'); }) }, 'Reset live values'),
    el('section', { class: 'live-states' }, el('h3', {}, 'Named states'), name, save, select,
      el('div', { class: 'live-actions' }, restore, defaults, remove),
      el('div', { class: 'live-actions' }, download, el('button', { type: 'button', onclick: () => input.click() }, 'Import states'), input)), status, fields);

  function sync(values, force = false) {
    for (const [key, input] of controls) {
      if (!force && (document.activeElement === input || dirty.has(key))) continue;
      const value = values[key];
      if (input.type === 'checkbox') input.checked = value;
      else input.value = input.dataset.json ? JSON.stringify(value, null, 2) : String(value ?? '');
      if (force) { invalid.delete(key); dirty.delete(key); input.removeAttribute('aria-invalid'); input.parentElement.querySelector('.live-error').textContent = ''; }
    }
  }
  return {
    setBook(next) { book = next; signature = null; name.value = ''; notify(''); updateStates(); },
    sync,
    notify,
    setTimeline(next, values) {
      timeline = next;
      const groups = timeline.components ?? [];
      const shape = JSON.stringify([Object.entries(next.variables ?? {}).map(([key, v]) => [key, v.type]), groups.map(c => [c.name, c.variablePrefix ?? c.trackPrefix])]);
      if (signature === shape) { sync(values); updateStates(); return; }
      signature = shape; controls.clear(); invalid.clear(); dirty.clear(); fields.replaceChildren();
      const sections = new Map();
      for (const [key, declaration] of Object.entries(next.variables ?? {})) {
        const component = [...groups].sort((a, b) => (b.variablePrefix ?? b.trackPrefix).length - (a.variablePrefix ?? a.trackPrefix).length).find(c => key.startsWith(c.variablePrefix ?? c.trackPrefix));
        const group = component?.name ?? 'Show', label = component ? key.slice((component.variablePrefix ?? component.trackPrefix).length) : key;
        if (!sections.has(group)) {
          const details = el('details', { open: '', class: 'live-group' }, el('summary', {}, group));
          sections.set(group, details); fields.append(details);
        }
        const json = ['object', 'array', 'null'].includes(declaration.type);
        const input = el(json || ['string', 'color', 'time'].includes(declaration.type) ? 'textarea' : 'input', {
          class: 'live-input', 'data-variable': key, 'aria-label': key,
          ...(json ? { 'data-json': 'true', rows: '4' } : declaration.type === 'boolean' ? { type: 'checkbox' } : declaration.type === 'number' ? { type: 'number', step: 'any' } : { rows: '2' }),
        });
        const error = el('small', { class: 'live-error', role: 'alert' });
        const commit = () => {
          try {
            const value = json ? JSON.parse(input.value) : declaration.type === 'boolean' ? input.checked : declaration.type === 'number' ? (input.value.trim() ? Number(input.value) : NaN) : input.value;
            onChange(key, value); invalid.delete(key); dirty.delete(key); input.removeAttribute('aria-invalid'); error.textContent = '';
          } catch (err) { invalid.add(key); input.setAttribute('aria-invalid', 'true'); error.textContent = err.message; }
        };
        input.addEventListener('input', () => { if (json) dirty.add(key); else if (!['number', 'boolean'].includes(declaration.type)) commit(); });
        input.addEventListener('change', commit);
        input.addEventListener('keydown', e => { if (e.key === 'Enter' && (input.tagName === 'INPUT' || e.ctrlKey || e.metaKey)) { e.preventDefault(); commit(); } });
        controls.set(key, input);
        sections.get(group).append(el('label', { class: 'live-field' }, el('span', {}, label), el('small', {}, json ? `${declaration.type === 'array' ? 'List' : 'Object'} · JSON` : ({ string: 'Text', number: 'Number', boolean: 'On / off', color: 'Color text', time: 'Time text' }[declaration.type] ?? declaration.type)), input, error));
      }
      if (!controls.size) fields.append(el('p', { class: 'hint' }, 'No live variables. Declare a var and use it in a text clip to add a control.'));
      sync(values, true); updateStates();
    },
  };
}
