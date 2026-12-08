import type {
  Maneuver,
  RouteOptions,
  RoutePath,
  RouteVariant,
  SavedRoute,
  TravelProfile,
  Waypoint,
} from '../types';
import { cumulativeDistances } from './geo';
import { newId } from './ids';
import { MT } from './maneuvers';
import { decodePolyline } from './polyline';
import { mirrorPath } from './reverse';

export const EXPORT_FORMAT = 'mapsoffline.routes';
export const EXPORT_VERSION = 1;

export type ExportedRoute = Omit<SavedRoute, 'offline'>;

export interface ExportFile {
  format: typeof EXPORT_FORMAT;
  version: number;
  app: string;
  exportedAt: string;
  routes: ExportedRoute[];
}

export function buildExportFile(routes: SavedRoute[], now = new Date()): ExportFile {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    app: 'MapsOffline',
    exportedAt: now.toISOString(),
    routes: routes.map(({ offline: _offline, ...rest }) => rest),
  };
}

export function exportFileName(routes: SavedRoute[], now = new Date()): string {
  const stamp = now.toISOString().slice(0, 10);
  if (routes.length === 1) {
    const slug = routes[0].name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 40);
    return `rota-${slug || 'sem-nome'}-${stamp}.json`;
  }
  return `rotas-mapsoffline-${stamp}.json`;
}

/* ------------------------------------------------------------------ */
/* Importação                                                           */
/* ------------------------------------------------------------------ */

const PROFILES: TravelProfile[] = ['auto', 'motorcycle', 'bicycle', 'pedestrian'];
const VARIANTS: RouteVariant[] = ['default', 'shortest', 'noHighways', 'noTolls', 'bikePaths', 'flat'];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

function parseWaypoint(v: unknown, i: number): Waypoint | null {
  if (!isObj(v)) return null;
  const lat = Number(v.lat);
  const lon = Number(v.lon ?? v.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return {
    id: isStr(v.id) && v.id ? v.id : newId(),
    lat,
    lon,
    name: isStr(v.name) && v.name.trim() ? v.name.trim() : `Ponto ${i + 1}`,
  };
}

function parseManeuver(v: unknown): Maneuver | null {
  if (!isObj(v)) return null;
  if (!isNum(v.type) || !isNum(v.beginShapeIndex)) return null;
  const strOpt = (x: unknown) => (isStr(x) ? x : undefined);
  return {
    type: v.type,
    instruction: isStr(v.instruction) ? v.instruction : '',
    verbalAlert: strOpt(v.verbalAlert),
    verbalPre: strOpt(v.verbalPre),
    verbalPost: strOpt(v.verbalPost),
    streetNames: Array.isArray(v.streetNames) ? v.streetNames.filter(isStr) : undefined,
    beginShapeIndex: Math.max(0, Math.round(v.beginShapeIndex)),
    endShapeIndex: isNum(v.endShapeIndex) ? Math.max(0, Math.round(v.endShapeIndex)) : Math.round(v.beginShapeIndex),
    length: isNum(v.length) ? v.length : 0,
    time: isNum(v.time) ? v.time : 0,
    roundaboutExitCount: isNum(v.roundaboutExitCount) ? v.roundaboutExitCount : undefined,
    bearingAfter: isNum(v.bearingAfter) ? v.bearingAfter : undefined,
  };
}

function parsePath(v: unknown): RoutePath | null {
  if (!isObj(v) || !isStr(v.polyline)) return null;
  let coordsCount = 0;
  let distance = 0;
  try {
    const coords = decodePolyline(v.polyline);
    coordsCount = coords.length;
    const cum = cumulativeDistances(coords);
    distance = cum[cum.length - 1] ?? 0;
  } catch {
    return null;
  }
  if (coordsCount < 2) return null;
  let maneuvers = Array.isArray(v.maneuvers)
    ? v.maneuvers.map(parseManeuver).filter((m): m is Maneuver => !!m && m.beginShapeIndex < coordsCount)
    : [];
  maneuvers.sort((a, b) => a.beginShapeIndex - b.beginShapeIndex);
  if (maneuvers.length < 2) {
    // Sem manobras válidas: cria início e chegada para a navegação funcionar.
    maneuvers = [
      { type: MT.Start, instruction: 'Siga pela rota', beginShapeIndex: 0, endShapeIndex: coordsCount - 1, length: distance, time: 0 },
      { type: MT.Destination, instruction: 'Você chegou ao destino', beginShapeIndex: coordsCount - 1, endShapeIndex: coordsCount - 1, length: 0, time: 0 },
    ];
  }
  const duration = isNum(v.duration) ? v.duration : maneuvers.reduce((acc, m) => acc + m.time, 0);
  return {
    polyline: v.polyline,
    maneuvers,
    distance: isNum(v.distance) ? v.distance : distance,
    duration,
    source: v.source === 'mirror' ? 'mirror' : 'valhalla',
    hasToll: v.hasToll === true,
    hasHighway: v.hasHighway === true,
    hasFerry: v.hasFerry === true,
  };
}

function parseOptions(v: unknown): RouteOptions {
  const o = isObj(v) ? v : {};
  return {
    avoidTolls: o.avoidTolls === true,
    avoidHighways: o.avoidHighways === true,
    avoidFerries: o.avoidFerries === true,
  };
}

export function parseRoute(v: unknown, index: number): { route?: SavedRoute; error?: string } {
  const label = `Rota ${index + 1}`;
  if (!isObj(v)) return { error: `${label}: formato inválido` };
  const waypointsRaw = Array.isArray(v.waypoints) ? v.waypoints : [];
  const waypoints = waypointsRaw.map(parseWaypoint);
  if (waypoints.length < 2 || waypoints.some((w) => !w)) {
    return { error: `${label}: precisa de pelo menos 2 pontos válidos` };
  }
  const forward = parsePath(v.forward);
  if (!forward) return { error: `${label}: trajeto de ida ausente ou inválido` };
  const backward = parsePath(v.backward) ?? mirrorPath(forward);
  const now = new Date().toISOString();
  const name = isStr(v.name) && v.name.trim() ? v.name.trim().slice(0, 120) : label;
  return {
    route: {
      id: isStr(v.id) && v.id ? v.id : newId(),
      name,
      profile: PROFILES.includes(v.profile as TravelProfile) ? (v.profile as TravelProfile) : 'auto',
      options: parseOptions(v.options),
      variant: VARIANTS.includes(v.variant as RouteVariant) ? (v.variant as RouteVariant) : 'default',
      label: isStr(v.label) ? v.label : undefined,
      waypoints: waypoints as Waypoint[],
      forward,
      backward,
      createdAt: isStr(v.createdAt) ? v.createdAt : now,
      updatedAt: isStr(v.updatedAt) ? v.updatedAt : now,
    },
  };
}

/**
 * Lê um arquivo JSON exportado pelo app. Aceita o arquivo completo
 * ({ format, routes: [...] }), uma lista de rotas ou uma rota sozinha.
 */
export function parseImportText(text: string): { routes: SavedRoute[]; errors: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { routes: [], errors: ['O arquivo não é um JSON válido.'] };
  }
  let list: unknown[];
  if (Array.isArray(data)) list = data;
  else if (isObj(data) && Array.isArray(data.routes)) {
    if (isNum(data.version) && data.version > EXPORT_VERSION) {
      return { routes: [], errors: ['Arquivo criado por uma versão mais nova do app.'] };
    }
    list = data.routes;
  } else if (isObj(data) && data.forward) list = [data];
  else return { routes: [], errors: ['Nenhuma rota encontrada no arquivo.'] };

  const routes: SavedRoute[] = [];
  const errors: string[] = [];
  list.forEach((item, i) => {
    const r = parseRoute(item, i);
    if (r.route) routes.push(r.route);
    else if (r.error) errors.push(r.error);
  });
  return { routes, errors };
}
