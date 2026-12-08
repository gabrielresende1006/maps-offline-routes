import type { BBox, LngLat } from '../types';
import { bboxOf, bboxUnion, cumulativeDistances, expandBBox, sampleAlong, toRad } from './geo';

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

export const tileKey = (t: TileCoord) => `${t.z}/${t.x}/${t.y}`;

const MAX_LAT = 85.0511287798;

export function lonToTileX(lon: number, z: number): number {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  return Math.min(n - 1, Math.max(0, x));
}

export function latToTileY(lat: number, z: number): number {
  const n = 2 ** z;
  const r = toRad(Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)));
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return Math.min(n - 1, Math.max(0, y));
}

export function tilesForBBox(b: BBox, z: number): TileCoord[] {
  const x0 = lonToTileX(b[0], z);
  const x1 = lonToTileX(b[2], z);
  const y0 = latToTileY(b[3], z);
  const y1 = latToTileY(b[1], z);
  const out: TileCoord[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y });
  return out;
}

export interface TilePlanOptions {
  /** Largura do corredor em volta da rota, para cada lado (m). */
  bufferMeters: number;
  /** Zoom máximo dos tiles vetoriais (OpenFreeMap: 14; acima disso o mapa amplia o z14). */
  maxZoom: number;
  /** A partir deste zoom baixa só o corredor; abaixo dele, a área inteira da rota. */
  corridorMinZoom: number;
  /** Margem da visão geral (zooms baixos), em metros. */
  overviewBufferMeters: number;
}

export const DEFAULT_TILE_PLAN: TilePlanOptions = {
  bufferMeters: 1000,
  maxZoom: 14,
  corridorMinZoom: 11,
  overviewBufferMeters: 5000,
};

/**
 * Lista de tiles necessários para usar a rota offline, sem repetição,
 * em ordem: visão geral primeiro e depois o corredor do início ao fim da rota.
 */
export function planRouteTiles(lines: LngLat[][], opts: TilePlanOptions = DEFAULT_TILE_PLAN): TileCoord[] {
  const valid = lines.filter((l) => l.length > 0);
  if (valid.length === 0) return [];
  const seen = new Set<string>();
  const out: TileCoord[] = [];
  const add = (t: TileCoord) => {
    const k = tileKey(t);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(t);
    }
  };

  let bbox = bboxOf(valid[0]);
  for (const l of valid.slice(1)) bbox = bboxUnion(bbox, bboxOf(l));
  const overview = expandBBox(bbox, opts.overviewBufferMeters);
  for (let z = 0; z < Math.min(opts.corridorMinZoom, opts.maxZoom + 1); z++) {
    tilesForBBox(overview, z).forEach(add);
  }

  const step = Math.max(50, Math.min(400, opts.bufferMeters * 0.5));
  for (const line of valid) {
    const cum = cumulativeDistances(line);
    for (const p of sampleAlong(line, cum, step)) {
      const b = expandBBox([p[0], p[1], p[0], p[1]], opts.bufferMeters);
      for (let z = opts.corridorMinZoom; z <= opts.maxZoom; z++) tilesForBBox(b, z).forEach(add);
    }
  }
  return out;
}

/** Monta a URL de um tile a partir do template {z}/{x}/{y}. */
export function tileUrl(template: string, t: TileCoord): string {
  return template.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y));
}
