import { isValidDateString } from '../../../shared/utils/date.ts';
import { isValidDni } from '../../../shared/utils/dni.ts';

export type Records = Record<string, unknown>;
type Source = { assignments: Records; drivers: Records; buses: Records };
type Entry = { nombreVisible: string };
type Day = Record<string, Entry>;
type Issue = {
  kind: 'invalid-assignment' | 'missing-driver' | 'invalid-driver' | 'missing-bus'
    | 'conflict' | 'invalid-directory';
  ids: string[];
};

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

export function planPilotDirectory(
  sources: Source, current: unknown, today: string, dates?: ReadonlySet<string>,
) {
  const inScope = (date: string) => date >= today && (!dates || dates.has(date));
  const issues: Issue[] = [];
  const assignments = new Map<string, { id: string; date: string; bus: unknown; name?: string }[]>();
  for (const [id, raw] of Object.entries(sources.assignments)) {
    const row = asRecord(raw);
    const date = row?.fecha;
    if (typeof date !== 'string' || !isValidDateString(date)) {
      if (!dates) issues.push({ kind: 'invalid-assignment', ids: [id] });
      continue;
    }
    if (!inScope(date)) continue;
    if (typeof row?.activo !== 'boolean' || typeof row.choferId !== 'string' || !isValidDni(row.choferId)
        || !isPathKey(id)) {
      issues.push({ kind: 'invalid-assignment', ids: [id] });
      continue;
    }
    if (!row.activo) continue;
    const driver = Object.hasOwn(sources.drivers, row.choferId) ? sources.drivers[row.choferId] : undefined;
    const profile = asRecord(driver);
    const name = profile && visibleName(profile);
    if (driver === undefined) issues.push({ kind: 'missing-driver', ids: [id] });
    else if (!profile || typeof profile.activo !== 'boolean' || !name) {
      issues.push({ kind: 'invalid-driver', ids: [id] });
    }
    const bus = row.busId;
    const validBus = isPathKey(bus) && Object.hasOwn(sources.buses, bus) && !!asRecord(sources.buses[bus]);
    if (!isPathKey(bus)) issues.push({ kind: 'invalid-assignment', ids: [id] });
    else if (!validBus) issues.push({ kind: 'missing-bus', ids: [id] });

    // Agrupar antes de filtrar bus y perfil: una asignación activa defectuosa
    // también puede contradecir a otra del mismo conductor y fecha.
    const key = `${row.choferId}/${date}`;
    const group = assignments.get(key) ?? [];
    group.push({ id, date, bus, name: validBus && profile?.activo === true ? name : undefined });
    assignments.set(key, group);
  }

  const desired = new Map<string, Map<string, Entry>>();
  for (const group of assignments.values()) {
    if (group.length > 1) {
      issues.push({ kind: 'conflict', ids: group.map(row => row.id).sort() });
      continue;
    }
    const [{ id, bus, date, name }] = group;
    if (!name) continue;
    const key = `${bus}/${date}`;
    const day = desired.get(key) ?? new Map<string, Entry>();
    day.set(id, { nombreVisible: name });
    desired.set(key, day);
  }

  const existing = new Map<string, unknown>();
  const directory = asRecord(current);
  if (current != null && !directory && !dates) issues.push({ kind: 'invalid-directory', ids: [] });
  for (const [bus, raw] of Object.entries(directory ?? {})) {
    const days = asRecord(raw);
    if (!days && !dates) issues.push({ kind: 'invalid-directory', ids: [bus] });
    for (const [date, day] of Object.entries(days ?? {})) {
      if (isValidDateString(date) && inScope(date)) existing.set(`${bus}/${date}`, day);
      else if (!isValidDateString(date) && !dates) issues.push({ kind: 'invalid-directory', ids: [bus, date] });
    }
  }

  const updates: Record<string, Day | null> = {};
  let upsertedDays = 0;
  let removedDays = 0;
  for (const key of new Set([...desired.keys(), ...existing.keys()])) {
    const entries = desired.get(key);
    const path = `directorioPiloto/${key}`;
    if (!entries) {
      updates[path] = null;
      removedDays++;
      continue;
    }
    const previous = asRecord(existing.get(key));
    if (previous && Object.keys(previous).length === entries.size && [...entries].every(([id, entry]) => {
      const saved = Object.hasOwn(previous, id) && asRecord(previous[id]);
      return saved && Object.keys(saved).length === 1 && saved.nombreVisible === entry.nombreVisible;
    })) continue;
    updates[path] = Object.fromEntries(entries);
    upsertedDays++;
  }
  return { updates, issues, upsertedDays, removedDays };
}
