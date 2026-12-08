import { lineSimilarity } from '../lib/geo';
import {
  buildRouteRequest,
  isNearDuplicate,
  parseRouteResponse,
  type ParsedRoute,
  type RouteRequestInput,
} from '../lib/valhalla';
import type { LngLat, RouteOptions, RoutePath, RouteVariant, TravelProfile, Waypoint } from '../types';
import { fetchJson, Throttle, trimSlash } from './http';

/** O servidor público do Valhalla é compartilhado: no máximo ~1 requisição por segundo. */
const valhallaThrottle = new Throttle(1100);

async function requestRoute(baseUrl: string, input: RouteRequestInput) {
  const json = await fetchJson<unknown>(`${trimSlash(baseUrl)}/route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildRouteRequest(input)),
    throttle: valhallaThrottle,
    timeoutMs: 30000,
    allowErrorJson: true,
  });
  return parseRouteResponse(json);
}

export interface RouteCandidate {
  key: string;
  label: string;
  variant: RouteVariant;
  path: RoutePath;
  coords: LngLat[];
}

interface VariantPlan {
  variant: RouteVariant;
  label: string;
}

function variantPlan(profile: TravelProfile, options: RouteOptions, main: RoutePath): VariantPlan[] {
  switch (profile) {
    case 'auto':
    case 'motorcycle': {
      const plan: VariantPlan[] = [{ variant: 'shortest', label: 'Mais curta' }];
      if (main.hasToll && !options.avoidTolls) plan.push({ variant: 'noTolls', label: 'Sem pedágio' });
      if (main.hasHighway && !options.avoidHighways) plan.push({ variant: 'noHighways', label: 'Sem rodovias' });
      return plan;
    }
    case 'bicycle':
      return [
        { variant: 'bikePaths', label: 'Mais ciclovias' },
        { variant: 'flat', label: 'Menos subidas' },
        { variant: 'shortest', label: 'Mais curta' },
      ];
    default:
      return [
        { variant: 'shortest', label: 'Mais curta' },
        { variant: 'flat', label: 'Menos subidas' },
      ];
  }
}

const MAX_CANDIDATES = 3;
const MAX_VARIANT_REQUESTS = 2;

/**
 * Busca a rota principal e alternativas. Com 2 pontos o Valhalla já devolve
 * alternativas; com paradas intermediárias (ou se vierem poucas) o app pede
 * variações (mais curta, sem pedágio, etc.) para oferecer opções.
 */
export async function searchRoutes(
  baseUrl: string,
  waypoints: Pick<Waypoint, 'lat' | 'lon'>[],
  profile: TravelProfile,
  options: RouteOptions,
): Promise<RouteCandidate[]> {
  const locations = waypoints.map((w) => ({ lat: w.lat, lon: w.lon }));
  const candidates: RouteCandidate[] = [];
  const add = (r: ParsedRoute, label: string, variant: RouteVariant) => {
    const dup = candidates.some(
      (c) => isNearDuplicate(c.path, r.path) || lineSimilarity(r.coords, c.coords, 25, 40) > 0.97,
    );
    if (!dup) candidates.push({ key: `${variant}-${candidates.length}`, label, variant, path: r.path, coords: r.coords });
  };

  const first = await requestRoute(baseUrl, { locations, profile, options, alternates: 2 });
  const mainLabel = profile === 'auto' || profile === 'motorcycle' ? 'Mais rápida' : 'Recomendada';
  add(first.main, mainLabel, 'default');
  first.alternates.forEach((a, i) => add(a, `Alternativa ${i + 1}`, 'default'));

  let tries = 0;
  for (const v of variantPlan(profile, options, first.main.path)) {
    if (candidates.length >= MAX_CANDIDATES || tries >= MAX_VARIANT_REQUESTS) break;
    tries++;
    try {
      const r = await requestRoute(baseUrl, { locations, profile, options, variant: v.variant });
      add(r.main, v.label, v.variant);
    } catch {
      // variação opcional: ignora falhas
    }
  }
  return candidates;
}

/**
 * Calcula a volta (fim → início) com os pontos invertidos, respeitando mão de
 * direção. Entre as alternativas, escolhe a mais parecida com a ida.
 */
export async function computeBackward(
  baseUrl: string,
  waypoints: Pick<Waypoint, 'lat' | 'lon'>[],
  profile: TravelProfile,
  options: RouteOptions,
  variant: RouteVariant,
  forwardCoords: LngLat[],
): Promise<RoutePath> {
  const locations = [...waypoints].reverse().map((w) => ({ lat: w.lat, lon: w.lon }));
  const res = await requestRoute(baseUrl, { locations, profile, options, variant, alternates: 2 });
  const all = [res.main, ...res.alternates];
  if (all.length === 1) return all[0].path;
  const target = [...forwardCoords].reverse();
  let best = all[0];
  let bestScore = -1;
  for (const c of all) {
    const score = lineSimilarity(target, c.coords);
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best.path;
}

/** Rota da posição atual até um ponto (usada para recalcular quando sai da rota). */
export async function routeFromHere(
  baseUrl: string,
  from: LngLat,
  heading: number | null,
  to: LngLat,
  profile: TravelProfile,
  options: RouteOptions,
): Promise<ParsedRoute> {
  const res = await requestRoute(baseUrl, {
    locations: [
      { lat: from[1], lon: from[0] },
      { lat: to[1], lon: to[0] },
    ],
    profile,
    options,
    startHeading: heading ?? undefined,
  });
  return res.main;
}

/** Testa se o servidor Valhalla responde (tela de configurações). */
export async function pingValhalla(baseUrl: string): Promise<boolean> {
  try {
    await fetchJson<unknown>(`${trimSlash(baseUrl)}/status`, { timeoutMs: 10000, throttle: valhallaThrottle });
    return true;
  } catch {
    return false;
  }
}
