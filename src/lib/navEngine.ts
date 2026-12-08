import type { BBox, LngLat, Maneuver, RoutePath } from '../types';
import {
  angleDiff,
  bboxOf,
  bearing,
  cumulativeDistances,
  haversine,
  pointAtDistance,
  projectOnSegment,
  segmentIndexAt,
} from './geo';
import { isDestinationType, MT, streetOf } from './maneuvers';
import { decodePolyline } from './polyline';

/** Rota pronta para navegação: geometria, distâncias acumuladas e manobras indexadas. */
export interface PreparedRoute {
  coords: LngLat[];
  cum: number[];
  total: number;
  maneuvers: Maneuver[];
  /** Distância (m) ao longo da rota onde cada manobra começa. */
  manAlong: number[];
  /** Tempo (s) do início da manobra i até o fim da rota. */
  timeFrom: number[];
  duration: number;
  bbox: BBox;
}

export function prepareFromCoords(coords: LngLat[], maneuvers: Maneuver[], duration?: number): PreparedRoute {
  const cum = cumulativeDistances(coords);
  const total = coords.length ? cum[cum.length - 1] : 0;
  const last = Math.max(0, coords.length - 1);
  const manAlong = maneuvers.map((m) => cum[Math.min(Math.max(m.beginShapeIndex, 0), last)] ?? 0);
  const timeFrom = new Array<number>(maneuvers.length + 1).fill(0);
  for (let i = maneuvers.length - 1; i >= 0; i--) timeFrom[i] = timeFrom[i + 1] + (maneuvers[i].time || 0);
  return {
    coords,
    cum,
    total,
    maneuvers,
    manAlong,
    timeFrom,
    duration: duration ?? timeFrom[0],
    bbox: coords.length ? bboxOf(coords) : [0, 0, 0, 0],
  };
}

export function prepareRoute(path: Pick<RoutePath, 'polyline' | 'maneuvers' | 'duration'>): PreparedRoute {
  return prepareFromCoords(decodePolyline(path.polyline), path.maneuvers, path.duration);
}

export interface Snap {
  /** índice do segmento */
  index: number;
  t: number;
  point: LngLat;
  /** distância percorrida ao longo da rota até o ponto projetado (m) */
  along: number;
  /** distância do usuário até a rota (m) */
  distance: number;
  /** rumo do segmento */
  bearing: number;
}

interface SnapHint {
  along: number;
  course?: number | null;
}

function searchRange(route: PreparedRoute, p: LngLat, from: number, to: number, hint?: SnapHint) {
  const { coords, cum } = route;
  let best: Snap | null = null;
  let bestScore = Infinity;
  for (let i = Math.max(0, from); i < Math.min(coords.length - 1, to); i++) {
    const proj = projectOnSegment(p, coords[i], coords[i + 1]);
    if (proj.distance > bestScore + 40) continue;
    const along = cum[i] + (cum[i + 1] - cum[i]) * proj.t;
    let score = proj.distance;
    let segBearing = -1;
    if (hint?.course !== undefined && hint.course !== null) {
      segBearing = bearing(coords[i], coords[i + 1]);
      // Penaliza trechos no sentido contrário (rotas que passam 2x pela mesma rua).
      if (Math.abs(angleDiff(hint.course, segBearing)) > 110) score += 25;
    }
    if (hint && along < hint.along - 40) score += 15;
    if (score < bestScore) {
      bestScore = score;
      best = {
        index: i,
        t: proj.t,
        point: proj.point,
        along,
        distance: proj.distance,
        bearing: segBearing >= 0 ? segBearing : bearing(coords[i], coords[i + 1]),
      };
    }
  }
  return { snap: best, score: bestScore };
}

/** Projeta a posição na rota. Com `hint`, procura primeiro perto da última posição conhecida. */
export function snapToRoute(route: PreparedRoute, p: LngLat, hint?: SnapHint): Snap {
  const n = route.coords.length;
  if (n < 2) {
    const point = route.coords[0] ?? p;
    return { index: 0, t: 0, point, along: 0, distance: haversine(p, point), bearing: 0 };
  }
  let result = { snap: null as Snap | null, score: Infinity };
  if (hint) {
    const from = segmentIndexAt(route.cum, hint.along - 150);
    const to = segmentIndexAt(route.cum, hint.along + 1500) + 2;
    result = searchRange(route, p, from, to, hint);
  }
  if (!result.snap || result.score > 60) {
    const full = searchRange(route, p, 0, n - 1, hint);
    if (full.snap && full.score < result.score) result = full;
  }
  return result.snap!;
}

/** Índice da primeira manobra (>= 1) que começa depois de `along`, ou -1. */
export function nextManeuverIndex(route: PreparedRoute, along: number): number {
  const { manAlong } = route;
  let lo = 1;
  let hi = manAlong.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (manAlong[mid] > along + 2) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return ans;
}

export interface Fix {
  lon: number;
  lat: number;
  accuracy?: number | null;
  /** rumo do deslocamento (graus) */
  course?: number | null;
  /** m/s */
  speed?: number | null;
  timestamp?: number;
}

/** Distância à frente (m) usada para a direção do mapa: cresce com a velocidade. */
export function lookAheadMeters(speed: number): number {
  return Math.min(45, Math.max(12, speed * 1.8));
}

/**
 * Direção da rota no ponto `along`, olhando um trecho à frente (corda de
 * `along - behind` até `along + ahead`). Suaviza os ziguezagues da linha e
 * começa a girar o mapa um pouco antes das curvas, terminando logo depois.
 */
export function routeBearingAt(route: PreparedRoute, along: number, ahead: number, behind = 5): number {
  const { coords, cum, total } = route;
  if (coords.length < 2) return 0;
  const at = Math.max(0, Math.min(total, along));
  const from = Math.max(0, at - behind);
  const to = Math.min(total, at + ahead);
  const a = pointAtDistance(coords, cum, from).point;
  const b = pointAtDistance(coords, cum, to).point;
  // Trecho curto demais (fim da rota, retorno em U): usa o rumo do segmento atual.
  if (to - from < 3 || haversine(a, b) < 2) return pointAtDistance(coords, cum, at).bearing;
  return bearing(a, b);
}

/** Mudanças menores que isso (graus) são ignoradas: o mapa não fica "tremendo". */
const BEARING_DEADBAND = 2;

/** Pontos mais perto que isso (m) dão lugar ao seguinte: o mapa não gira de repente ao passar por eles. */
export const NEXT_POINT_MIN_M = 30;

/**
 * Próximo ponto de manobra à frente de `along` (o ponto branco no mapa),
 * pulando os que estão a menos de NEXT_POINT_MIN_M. O último ponto é a chegada.
 */
export function nextPointAhead(route: PreparedRoute, along: number): { point: LngLat; along: number } | null {
  let target = route.total;
  for (let i = 0; i < route.maneuvers.length; i++) {
    const a = route.manAlong[i];
    if (a - along >= NEXT_POINT_MIN_M) {
      target = a;
      break;
    }
  }
  if (target - along < NEXT_POINT_MIN_M) return null;
  return { point: pointAtDistance(route.coords, route.cum, target).point, along: target };
}

export interface NavProgress {
  snap: Snap;
  along: number;
  remainingDistance: number;
  remainingTime: number;
  currentIndex: number;
  nextIndex: number;
  distanceToNext: number;
  offRoute: boolean;
  arrived: boolean;
  userPoint: LngLat;
  displayPoint: LngLat;
  displayBearing: number;
  /** Rumo até o próximo ponto (modo "próximo ponto para cima"); fora da rota, até o ponto de retorno. */
  nextPointBearing: number;
  /** Distância (m) até esse ponto; 0 = sem ponto à frente (chegando). */
  nextPointDistance: number;
  speed: number;
}

export interface SessionOptions {
  offRouteMeters: number;
  arrivalMeters?: number;
}

/** Acompanha o progresso do usuário na rota a cada nova posição. */
export class NavigationSession {
  route: PreparedRoute;
  private opts: SessionOptions;
  private lastAlong: number | null = null;
  private offCount = 0;
  private arrived = false;
  private lastBearing = 0;
  private lastNextBearing: number | null = null;
  /** Ponto-alvo atual (distância na rota): só avança, para não "pular" de volta com o ruído do GPS. */
  private nextTargetAlong = 0;

  constructor(route: PreparedRoute, opts: SessionOptions) {
    this.route = route;
    this.opts = opts;
  }

  /** Troca a rota (ex.: após recalcular um desvio), começando em `along`. */
  setRoute(route: PreparedRoute, along = 0) {
    this.route = route;
    this.lastAlong = along;
    this.offCount = 0;
    this.nextTargetAlong = 0;
  }

  get currentAlong() {
    return this.lastAlong ?? 0;
  }

  update(fix: Fix): NavProgress {
    const route = this.route;
    const p: LngLat = [fix.lon, fix.lat];
    const speed = fix.speed && fix.speed > 0 ? fix.speed : 0;
    const course =
      fix.course !== undefined && fix.course !== null && fix.course >= 0 && speed > 1.5 ? fix.course : null;
    const snap = snapToRoute(route, p, { along: this.lastAlong ?? 0, course });

    const accuracy = Math.min(Math.max(fix.accuracy ?? 10, 5), 50);
    const threshold = this.opts.offRouteMeters + accuracy * 0.5;
    if (snap.distance > threshold) this.offCount++;
    else this.offCount = 0;
    const offRoute = this.offCount >= 3;
    if (!offRoute && snap.distance <= threshold) this.lastAlong = snap.along;
    const along = this.lastAlong ?? snap.along;

    const remainingDistance = Math.max(0, route.total - along);
    const end = route.coords[route.coords.length - 1];
    const arrivalM = this.opts.arrivalMeters ?? 25;
    if (
      !this.arrived &&
      ((remainingDistance <= Math.max(arrivalM, accuracy * 0.6) && snap.distance <= threshold * 1.5) ||
        (end && haversine(p, end) <= Math.max(arrivalM, accuracy * 0.6)))
    ) {
      this.arrived = true;
    }

    const next = nextManeuverIndex(route, along);
    const lastIdx = route.maneuvers.length - 1;
    const current = next === -1 ? lastIdx : Math.max(0, next - 1);
    const distanceToNext = next === -1 ? 0 : Math.max(0, route.manAlong[next] - along);
    let remainingTime = 0;
    if (lastIdx >= 0) {
      const curStart = route.manAlong[current] ?? 0;
      const curEnd = next === -1 ? route.total : route.manAlong[next];
      const frac = curEnd > curStart ? Math.min(1, Math.max(0, (curEnd - along) / (curEnd - curStart))) : 0;
      remainingTime = (next === -1 ? 0 : route.timeFrom[next]) + (route.maneuvers[current]?.time ?? 0) * frac;
    }

    // Direção do mapa e da seta: na rota, segue a direção da rota um pouco à frente;
    // fora dela, o rumo do GPS (em movimento) ou a última direção (parado).
    let displayBearing = this.lastBearing;
    if (!offRoute) displayBearing = routeBearingAt(route, along, lookAheadMeters(speed));
    else if (course !== null) displayBearing = course;
    if (Math.abs(angleDiff(this.lastBearing, displayBearing)) < BEARING_DEADBAND) displayBearing = this.lastBearing;
    this.lastBearing = displayBearing;

    // Próximo ponto para cima: aponta para a próxima manobra (ou, fora da rota, para o ponto de retorno).
    const from: LngLat = offRoute ? p : snap.point;
    let target: LngLat | null = null;
    if (offRoute) {
      target = this.rejoinPoint(p).point;
    } else {
      const ahead = nextPointAhead(route, along);
      if (ahead) {
        let targetAlong = ahead.along;
        if (this.nextTargetAlong > targetAlong && this.nextTargetAlong - along >= 10) targetAlong = this.nextTargetAlong;
        this.nextTargetAlong = targetAlong;
        target = targetAlong === ahead.along ? ahead.point : pointAtDistance(route.coords, route.cum, targetAlong).point;
      }
    }
    const nextPointDistance = target ? haversine(from, target) : 0;
    let nextPointBearing = this.lastNextBearing ?? displayBearing;
    if (target && nextPointDistance >= 10) nextPointBearing = bearing(from, target);
    if (this.lastNextBearing !== null && Math.abs(angleDiff(this.lastNextBearing, nextPointBearing)) < BEARING_DEADBAND) {
      nextPointBearing = this.lastNextBearing;
    }
    this.lastNextBearing = nextPointBearing;

    return {
      snap,
      along,
      remainingDistance,
      remainingTime,
      currentIndex: current,
      nextIndex: next,
      distanceToNext,
      offRoute,
      arrived: this.arrived,
      userPoint: p,
      displayPoint: offRoute ? p : snap.point,
      displayBearing,
      nextPointBearing,
      nextPointDistance,
      speed,
    };
  }

  /** Ponto mais próximo da rota restante, para guiar o usuário de volta. */
  rejoinPoint(p: LngLat): { point: LngLat; along: number; distance: number } {
    const route = this.route;
    const from = segmentIndexAt(route.cum, (this.lastAlong ?? 0) - 50);
    const r = searchRange(route, p, from, route.coords.length - 1);
    const s = r.snap ?? snapToRoute(route, p);
    return { point: s.point, along: s.along, distance: s.distance };
  }
}

/**
 * Junta um desvio (calculado online da posição atual até um ponto da rota)
 * com o restante da rota original, a partir de `joinAlong`.
 */
export function spliceDetour(
  route: PreparedRoute,
  detourCoords: LngLat[],
  detourManeuvers: Maneuver[],
  joinAlong: number,
): PreparedRoute {
  const join = pointAtDistance(route.coords, route.cum, joinAlong);
  const i = join.index;
  const tail: LngLat[] = [join.point, ...route.coords.slice(i + 1)];
  const offset = detourCoords.length;
  const coords = [...detourCoords, ...tail];

  const maneuvers: Maneuver[] = detourManeuvers
    .filter((m) => !isDestinationType(m.type))
    .map((m) => ({ ...m }));

  // Manobra que marca a volta para a rota original.
  const nextOrig = nextManeuverIndex(route, joinAlong);
  const activeIdx = nextOrig === -1 ? route.maneuvers.length - 1 : Math.max(0, nextOrig - 1);
  const active = route.maneuvers[activeIdx];
  const street = streetOf(active);
  const rejoinText = street ? `Continue pela ${street}` : 'Continue pela rota';
  const firstTailAlong = nextOrig === -1 ? route.total : route.manAlong[nextOrig];
  const partialTime =
    active && active.length > 0 ? active.time * Math.max(0, (firstTailAlong - joinAlong) / active.length) : 0;
  maneuvers.push({
    type: MT.Continue,
    instruction: rejoinText,
    verbalAlert: `${rejoinText}.`,
    verbalPre: `${rejoinText}.`,
    streetNames: street ? [street] : undefined,
    beginShapeIndex: Math.max(0, offset - 1),
    endShapeIndex: offset,
    length: Math.max(0, firstTailAlong - joinAlong),
    time: partialTime,
  });

  for (let k = Math.max(1, nextOrig === -1 ? route.maneuvers.length : nextOrig); k < route.maneuvers.length; k++) {
    const m = route.maneuvers[k];
    const begin = offset + Math.max(0, m.beginShapeIndex - i);
    const endIdx = offset + Math.max(0, m.endShapeIndex - i);
    maneuvers.push({ ...m, beginShapeIndex: begin, endShapeIndex: endIdx });
  }
  for (let k = 0; k < maneuvers.length - 1; k++) maneuvers[k].endShapeIndex = maneuvers[k + 1].beginShapeIndex;

  const duration = maneuvers.reduce((acc, m) => acc + (m.time || 0), 0);
  return prepareFromCoords(coords, maneuvers, duration);
}
