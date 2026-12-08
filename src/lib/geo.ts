import type { BBox, LngLat } from '../types';

export const EARTH_RADIUS_M = 6371008.8;
const RAD = Math.PI / 180;
/** Metros por grau de latitude (aproximação usada nas projeções locais). */
export const M_PER_DEG = 111320;

export const toRad = (deg: number) => deg * RAD;
export const toDeg = (rad: number) => rad / RAD;

export function haversine(a: LngLat, b: LngLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Rumo inicial de `a` para `b`, em graus [0, 360). */
export function bearing(a: LngLat, b: LngLat): number {
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const dLon = toRad(b[0] - a[0]);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return normalizeBearing(toDeg(Math.atan2(y, x)));
}

export function normalizeBearing(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Diferença angular com sinal (to - from) no intervalo [-180, 180). Positivo = à direita. */
export function angleDiff(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

export function destinationPoint(p: LngLat, bearingDeg: number, distance: number): LngLat {
  const delta = distance / EARTH_RADIUS_M;
  const theta = toRad(bearingDeg);
  const phi1 = toRad(p[1]);
  const lambda1 = toRad(p[0]);
  const phi2 = Math.asin(
    Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta),
  );
  const lambda2 =
    lambda1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(phi1),
      Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2),
    );
  return [((toDeg(lambda2) + 540) % 360) - 180, toDeg(phi2)];
}

/** Distância acumulada (m) em cada vértice. */
export function cumulativeDistances(coords: LngLat[]): number[] {
  const cum = new Array<number>(coords.length);
  let total = 0;
  for (let i = 0; i < coords.length; i++) {
    if (i > 0) total += haversine(coords[i - 1], coords[i]);
    cum[i] = total;
  }
  return cum;
}

/** Índice i do segmento tal que cum[i] <= d < cum[i+1] (limitado a [0, n-2]). */
export function segmentIndexAt(cum: number[], d: number): number {
  const n = cum.length;
  if (n < 2 || d <= 0) return 0;
  if (d >= cum[n - 1]) return n - 2;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Rumo do segmento i, pulando segmentos de comprimento zero. */
export function segmentBearing(coords: LngLat[], i: number): number {
  const n = coords.length;
  if (n < 2) return 0;
  const a = Math.max(0, Math.min(i, n - 2));
  for (let j = a; j < n - 1; j++) {
    if (coords[j][0] !== coords[j + 1][0] || coords[j][1] !== coords[j + 1][1]) {
      return bearing(coords[j], coords[j + 1]);
    }
  }
  for (let j = a; j > 0; j--) {
    if (coords[j][0] !== coords[j - 1][0] || coords[j][1] !== coords[j - 1][1]) {
      return bearing(coords[j - 1], coords[j]);
    }
  }
  return 0;
}

export function pointAtDistance(
  coords: LngLat[],
  cum: number[],
  d: number,
): { point: LngLat; index: number; bearing: number } {
  if (coords.length === 0) return { point: [0, 0], index: 0, bearing: 0 };
  if (coords.length === 1) return { point: coords[0], index: 0, bearing: 0 };
  const i = segmentIndexAt(cum, d);
  const a = coords[i];
  const b = coords[i + 1];
  const segLen = cum[i + 1] - cum[i];
  const t = segLen > 0 ? Math.min(1, Math.max(0, (d - cum[i]) / segLen)) : 0;
  return {
    point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    index: i,
    bearing: segmentBearing(coords, i),
  };
}

export interface SegmentProjection {
  t: number;
  point: LngLat;
  distance: number;
}

/** Projeta `p` no segmento ab usando projeção equiretangular local (precisa para poucos km). */
export function projectOnSegment(p: LngLat, a: LngLat, b: LngLat): SegmentProjection {
  const kx = Math.cos(toRad(p[1])) * M_PER_DEG;
  const ky = M_PER_DEG;
  const ax = (a[0] - p[0]) * kx;
  const ay = (a[1] - p[1]) * ky;
  const bx = (b[0] - p[0]) * kx;
  const by = (b[1] - p[1]) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const px = ax + dx * t;
  const py = ay + dy * t;
  return {
    t,
    point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    distance: Math.sqrt(px * px + py * py),
  };
}

export interface LineProjection extends SegmentProjection {
  /** índice do segmento (vértice inicial) */
  index: number;
}

/** Ponto mais próximo de `p` na linha, procurando nos segmentos [from, to). */
export function nearestPointOnLine(
  coords: LngLat[],
  p: LngLat,
  from = 0,
  to = coords.length - 1,
): LineProjection {
  if (coords.length === 1) {
    return { index: 0, t: 0, point: coords[0], distance: haversine(p, coords[0]) };
  }
  let best: LineProjection = { index: 0, t: 0, point: coords[0], distance: Infinity };
  const start = Math.max(0, from);
  const end = Math.min(coords.length - 1, to);
  for (let i = start; i < end; i++) {
    const proj = projectOnSegment(p, coords[i], coords[i + 1]);
    if (proj.distance < best.distance) best = { ...proj, index: i };
  }
  return best;
}

export function bboxOf(coords: LngLat[]): BBox {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const [lon, lat] of coords) {
    if (lon < w) w = lon;
    if (lon > e) e = lon;
    if (lat < s) s = lat;
    if (lat > n) n = lat;
  }
  return [w, s, e, n];
}

export function bboxUnion(a: BBox, b: BBox): BBox {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

/** Expande a caixa em `meters` para cada lado. */
export function expandBBox(b: BBox, meters: number): BBox {
  const midLat = (b[1] + b[3]) / 2;
  const dLat = meters / M_PER_DEG;
  const dLon = meters / (M_PER_DEG * Math.max(0.01, Math.cos(toRad(midLat))));
  return [
    Math.max(-180, b[0] - dLon),
    Math.max(-85.0511, b[1] - dLat),
    Math.min(180, b[2] + dLon),
    Math.min(85.0511, b[3] + dLat),
  ];
}

/** Pontos a cada `step` metros ao longo da linha (inclui início e fim). */
export function sampleAlong(coords: LngLat[], cum: number[], step: number): LngLat[] {
  if (coords.length < 2) return coords.slice();
  const total = cum[cum.length - 1];
  const out: LngLat[] = [];
  for (let d = 0; d < total; d += step) out.push(pointAtDistance(coords, cum, d).point);
  out.push(coords[coords.length - 1]);
  return out;
}

/**
 * Fração (0..1) das amostras de `a` que ficam a menos de `tolerance` metros de `b`.
 * Usada para escolher, entre alternativas, a volta mais parecida com a ida.
 */
export function lineSimilarity(a: LngLat[], b: LngLat[], tolerance = 35, samples = 60): number {
  if (a.length < 2 || b.length < 2) return 0;
  const cum = cumulativeDistances(a);
  const total = cum[cum.length - 1];
  if (total <= 0) return 0;
  let hits = 0;
  for (let i = 0; i < samples; i++) {
    const d = (total * (i + 0.5)) / samples;
    const p = pointAtDistance(a, cum, d).point;
    if (nearestPointOnLine(b, p).distance <= tolerance) hits++;
  }
  return hits / samples;
}

const CARDINALS = ['norte', 'nordeste', 'leste', 'sudeste', 'sul', 'sudoeste', 'oeste', 'noroeste'];

export function cardinalName(bearingDeg: number): string {
  return CARDINALS[Math.round(normalizeBearing(bearingDeg) / 45) % 8];
}
