import { buildHybridStyle, localizeStyle, type StyleJson } from '../lib/styles';
import type { MapStyleId, MapType } from '../types';
import { kvGet, kvSet } from './db';
import { fetchJson } from './http';

/** Mapas vetoriais gratuitos, sem chave de API: https://openfreemap.org */
export const OPENFREEMAP_URL = 'https://tiles.openfreemap.org';
export const TILEJSON_URL = `${OPENFREEMAP_URL}/planet`;
export const DEFAULT_ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> ' +
  '<a href="https://www.openmaptiles.org/" target="_blank">&copy; OpenMapTiles</a> ' +
  'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>';

export const MAP_STYLES: { id: MapStyleId; label: string }[] = [
  { id: 'liberty', label: 'Liberty (colorido)' },
  { id: 'bright', label: 'Bright' },
  { id: 'positron', label: 'Positron (claro)' },
];

export const onlineStyleUrl = (id: MapStyleId) => `${OPENFREEMAP_URL}/styles/${id}`;

export const MAP_TYPES: { id: MapType; label: string; description: string }[] = [
  { id: 'standard', label: 'Padrão', description: 'Mapa desenhado (funciona offline)' },
  { id: 'hybrid', label: 'Híbrido', description: 'Satélite com ruas e nomes (precisa de internet)' },
];

/** Fotos de satélite (Esri World Imagery), sem chave de API. */
export const SATELLITE_TILES = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
];
export const SATELLITE_ATTRIBUTION =
  'Imagens <a href="https://www.esri.com" target="_blank">&copy; Esri</a> — Esri, Maxar, Earthstar Geographics e comunidade GIS';

/**
 * Versão híbrida de um estilo (JSON em texto). Devolve null se não der para
 * converter (ex.: o estilo é só uma URL, quando nunca foi baixado).
 */
export function hybridStyleOf(style: string): string | null {
  if (!style.trimStart().startsWith('{')) return null;
  try {
    const json = JSON.parse(style) as StyleJson;
    if (!json || !Array.isArray(json.layers)) return null;
    return JSON.stringify(buildHybridStyle(json, { tiles: SATELLITE_TILES, attribution: SATELLITE_ATTRIBUTION }));
  } catch {
    return null;
  }
}

/** Baixa o estilo e troca os rótulos para português. */
export async function fetchStyleJson(id: MapStyleId): Promise<StyleJson> {
  const style = await fetchJson<StyleJson>(onlineStyleUrl(id), { timeoutMs: 15000 });
  if (!style || !Array.isArray(style.layers)) throw new Error('Estilo de mapa inválido');
  return localizeStyle(style);
}

const memory = new Map<MapStyleId, string>();

/**
 * Estilo para os mapas online (planejamento). Fica guardado no banco para
 * abrir mesmo sem internet (o MapLibre reaproveita os tiles do cache).
 */
export async function getOnlineStyle(id: MapStyleId): Promise<string> {
  const cached = memory.get(id);
  if (cached) return cached;
  try {
    const json = JSON.stringify(await fetchStyleJson(id));
    memory.set(id, json);
    kvSet(`style:${id}`, json).catch(() => undefined);
    return json;
  } catch {
    const saved = await kvGet<string>(`style:${id}`).catch(() => null);
    if (saved) {
      memory.set(id, saved);
      return saved;
    }
    return onlineStyleUrl(id);
  }
}
