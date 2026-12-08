import type { OfflineMapInfo, SavedRoute } from '../types';
import { getDb } from './db';

type Listener = () => void;
const listeners = new Set<Listener>();

/** Avisa as telas quando alguma rota muda (salvar, excluir, progresso do mapa offline). */
export function onRoutesChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      // ignora erro de quem está ouvindo
    }
  });
}

function parse(data: string): SavedRoute | null {
  try {
    return JSON.parse(data) as SavedRoute;
  } catch {
    return null;
  }
}

export async function listRoutes(): Promise<SavedRoute[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ data: string }>('SELECT data FROM routes ORDER BY updated_at DESC');
  return rows.map((r) => parse(r.data)).filter((r): r is SavedRoute => !!r);
}

export async function getRoute(id: string): Promise<SavedRoute | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ data: string }>('SELECT data FROM routes WHERE id = ?', id);
  return row ? parse(row.data) : null;
}

export async function routeExists(id: string): Promise<boolean> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ id: string }>('SELECT id FROM routes WHERE id = ?', id);
  return !!row;
}

export async function saveRoute(route: SavedRoute, { silent = false } = {}): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO routes (id, name, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, data = excluded.data, updated_at = excluded.updated_at`,
    route.id,
    route.name,
    JSON.stringify(route),
    route.createdAt,
    route.updatedAt,
  );
  if (!silent) emit();
}

export async function deleteRoute(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM routes WHERE id = ?', id);
  emit();
}

export async function renameRoute(id: string, name: string): Promise<void> {
  const route = await getRoute(id);
  if (!route) return;
  await saveRoute({ ...route, name, updatedAt: new Date().toISOString() });
}

/** Atualiza só os dados do mapa offline (não muda a data de atualização da rota). */
export async function setOfflineInfo(id: string, offline: OfflineMapInfo | undefined): Promise<void> {
  const route = await getRoute(id);
  if (!route) return;
  const next: SavedRoute = { ...route, offline };
  if (!offline) delete next.offline;
  await saveRoute(next);
}
