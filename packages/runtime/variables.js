// Live values belong to a player, never to its reusable Timeline IR. Clone at the API boundary so
// callers and event listeners cannot change a running composition by mutating a supplied object.
export function copyVariableValue(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'object' || seen.has(value)) throw new TypeError('Variable values must be finite JSON values without cycles');
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== null && Object.getPrototypeOf(prototype) !== null) throw new TypeError('Variable objects must be plain objects');
  seen.add(value);
  try {
    return Array.isArray(value) ? value.map(v => copyVariableValue(v, seen))
      : Object.fromEntries(Object.entries(value).map(([key, v]) => [key, copyVariableValue(v, seen)]));
  } finally { seen.delete(value); }
}

export function variableDeclaration(timeline, name) {
  if (typeof name !== 'string') throw new TypeError('A variable name must be a string');
  if (!Object.hasOwn(timeline.variables ?? {}, name)) throw new RangeError(`Unknown runtime variable '${name}'`);
  return timeline.variables[name];
}

export function checkedVariableValue(timeline, name, value) {
  const declaration = variableDeclaration(timeline, name);
  const expected = declaration.type === 'array' ? 'array' : ['color', 'time'].includes(declaration.type) ? 'string' : declaration.type;
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (actual !== expected) throw new TypeError(`Variable '${name}' expects ${expected}, got ${actual}`);
  return copyVariableValue(value);
}
