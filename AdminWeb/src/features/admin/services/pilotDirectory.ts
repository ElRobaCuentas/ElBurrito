export type Records = Record<string, unknown>;

export function asRecord(value: unknown): Records | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Records : undefined;
}

export function isPathKey(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value === value.trim()
    && [...value].every(char => !'.#$[]/'.includes(char) && char.charCodeAt(0) > 31 && char.charCodeAt(0) !== 127);
}

export function visibleName(profile: Records): string | undefined {
  const { nombre, apellidos } = profile;
  if (typeof nombre !== 'string' || !nombre.trim() || typeof apellidos !== 'string' || !apellidos.trim()) return;
  return `${nombre.trim()} ${apellidos.trim()}`;
}
