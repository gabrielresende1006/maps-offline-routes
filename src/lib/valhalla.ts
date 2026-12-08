import type {
  LngLat,
  Maneuver,
  RouteOptions,
  RoutePath,
  RouteVariant,
  TravelProfile,
} from '../types';
import { buildInstruction, isDestinationType, isStartType, MT, sanitizeText, streetOf } from './maneuvers';
import { decodePolyline, encodePolyline } from './polyline';

/* ------------------------------------------------------------------ */
/* Requisição                                                           */
/* ------------------------------------------------------------------ */

export interface RouteRequestInput {
  locations: { lat: number; lon: number }[];
  profile: TravelProfile;
  options: RouteOptions;
  variant?: RouteVariant;
  /** Número de alternativas (só funciona com 2 pontos). */
  alternates?: number;
  language?: string;
  /** Rumo atual do usuário no primeiro ponto (usado ao recalcular). */
  startHeading?: number;
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

export function buildCostingOptions(
  profile: TravelProfile,
  options: RouteOptions,
  variant: RouteVariant = 'default',
): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  if (options.avoidFerries) o.use_ferry = 0;
  if (variant === 'shortest') o.shortest = true;
  if (profile === 'auto' || profile === 'motorcycle') {
    if (options.avoidTolls || variant === 'noTolls') o.use_tolls = 0;
    if (options.avoidHighways || variant === 'noHighways') o.use_highways = 0;
  }
  if (profile === 'bicycle') {
    o.bicycle_type = 'Hybrid';
    if (variant === 'bikePaths') o.use_roads = 0.1;
    if (variant === 'flat') o.use_hills = 0.1;
  }
  if (profile === 'pedestrian' && variant === 'flat') o.use_hills = 0.1;
  return o;
}

export function buildRouteRequest(input: RouteRequestInput): Record<string, unknown> {
  const { locations, profile, options, variant = 'default' } = input;
  if (locations.length < 2) throw new Error('São necessários pelo menos 2 pontos');
  const locs = locations.map((p, i) => {
    const isEnd = i === 0 || i === locations.length - 1;
    const loc: Record<string, unknown> = {
      lat: round6(p.lat),
      lon: round6(p.lon),
      // Paradas intermediárias como "through": não quebram a rota em trechos
      // e não geram manobras de chegada/partida.
      type: isEnd ? 'break' : 'through',
    };
    if (i === 0 && input.startHeading !== undefined && Number.isFinite(input.startHeading)) {
      loc.heading = Math.round(input.startHeading);
      loc.heading_tolerance = 60;
    }
    return loc;
  });
  const body: Record<string, unknown> = {
    locations: locs,
    costing: profile,
    costing_options: { [profile]: buildCostingOptions(profile, options, variant) },
    directions_options: { units: 'kilometers', language: input.language ?? 'pt-BR' },
  };
  if (input.alternates && input.alternates > 0 && locations.length === 2) {
    body.alternates = input.alternates;
  }
  return body;
}

/* ------------------------------------------------------------------ */
/* Resposta                                                             */
/* ------------------------------------------------------------------ */

interface VManeuver {
  type: number;
  instruction?: string;
  verbal_transition_alert_instruction?: string;
  verbal_pre_transition_instruction?: string;
  verbal_post_transition_instruction?: string;
  street_names?: string[];
  begin_shape_index: number;
  end_shape_index: number;
  length?: number;
  time?: number;
  roundabout_exit_count?: number;
  bearing_after?: number;
}

interface VLeg {
  shape: string;
  maneuvers: VManeuver[];
}

interface VTrip {
  legs: VLeg[];
  units?: string;
  summary?: {
    length?: number;
    time?: number;
    has_toll?: boolean;
    has_highway?: boolean;
    has_ferry?: boolean;
  };
}

interface VResponse {
  trip?: VTrip;
  alternates?: { trip?: VTrip }[];
  error?: string;
  error_code?: number;
}

export class ValhallaError extends Error {
  code?: number;
  constructor(message: string, code?: number) {
    super(message);
    this.name = 'ValhallaError';
    this.code = code;
  }
}

/** Mensagens em português para os erros mais comuns do Valhalla. */
export function describeValhallaError(code?: number, raw?: string): string {
  switch (code) {
    case 170:
    case 171:
      return 'Não há vias próximas de um dos pontos. Escolha um ponto mais perto de uma rua.';
    case 154:
      return 'A distância entre os pontos excede o limite do servidor de rotas.';
    case 158:
      return 'A rota tem pontos demais para o servidor de rotas.';
    case 442:
      return 'Nenhum caminho encontrado entre os pontos escolhidos.';
    case 443:
      return 'Nenhum caminho encontrado para o meio de transporte escolhido.';
    default:
      return raw ? `Erro do servidor de rotas: ${raw}` : 'Erro desconhecido do servidor de rotas.';
  }
}

export interface ParsedRoute {
  path: RoutePath;
  coords: LngLat[];
}

export function parseRouteResponse(json: unknown): { main: ParsedRoute; alternates: ParsedRoute[] } {
  if (!json || typeof json !== 'object') {
    throw new ValhallaError('Resposta inválida do servidor de rotas.');
  }
  const r = json as VResponse;
  if (r.error || r.error_code) throw new ValhallaError(describeValhallaError(r.error_code, r.error), r.error_code);
  if (!r.trip || !Array.isArray(r.trip.legs) || r.trip.legs.length === 0) {
    throw new ValhallaError('O servidor de rotas não devolveu nenhuma rota.');
  }
  const main = parseTrip(r.trip);
  const alternates = (r.alternates ?? [])
    .filter((a): a is { trip: VTrip } => !!a?.trip && Array.isArray(a.trip.legs))
    .map((a) => parseTrip(a.trip));
  return { main, alternates };
}

function lowerFirst(s: string) {
  return s ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

function convertManeuver(vm: VManeuver, offset: number, unitMeters: number, next?: VManeuver): Maneuver {
  let instruction = sanitizeText(vm.instruction) ?? '';
  let verbalPre = sanitizeText(vm.verbal_pre_transition_instruction);
  let verbalAlert = sanitizeText(vm.verbal_transition_alert_instruction);
  if (vm.type === MT.RoundaboutEnter) {
    // O texto do Valhalla para rotatórias costuma vir em inglês: gera o nosso.
    const exitStreet = next && next.type === MT.RoundaboutExit ? streetOf({ streetNames: next.street_names }) : undefined;
    instruction = buildInstruction(MT.RoundaboutEnter, exitStreet, { exitCount: vm.roundabout_exit_count });
    verbalPre = instruction;
    verbalAlert = instruction;
  }
  return {
    type: vm.type,
    instruction,
    verbalAlert,
    verbalPre,
    verbalPost: sanitizeText(vm.verbal_post_transition_instruction),
    streetNames: vm.street_names?.filter(Boolean),
    beginShapeIndex: vm.begin_shape_index + offset,
    endShapeIndex: vm.end_shape_index + offset,
    length: (vm.length ?? 0) * unitMeters,
    time: vm.time ?? 0,
    roundaboutExitCount: vm.roundabout_exit_count,
    bearingAfter: vm.bearing_after,
  };
}

/** Converte uma "trip" do Valhalla (1 ou mais trechos) em um único caminho contínuo. */
export function parseTrip(trip: VTrip): ParsedRoute {
  const unitMeters = trip.units === 'miles' ? 1609.344 : 1000;
  const coords: LngLat[] = [];
  const maneuvers: Maneuver[] = [];
  const lastLeg = trip.legs.length - 1;

  trip.legs.forEach((leg, legIndex) => {
    const legCoords = decodePolyline(leg.shape ?? '', 6);
    let offset = coords.length;
    if (legIndex > 0 && legCoords.length > 0 && coords.length > 0) {
      // O primeiro ponto do trecho repete o último do trecho anterior.
      offset = coords.length - 1;
      for (let i = 1; i < legCoords.length; i++) coords.push(legCoords[i]);
    } else {
      for (const c of legCoords) coords.push(c);
    }
    const vms = leg.maneuvers ?? [];
    vms.forEach((vm, i) => {
      if (legIndex < lastLeg && isDestinationType(vm.type)) return; // chegada intermediária
      const m = convertManeuver(vm, offset, unitMeters, vms[i + 1]);
      if (legIndex > 0 && isStartType(vm.type)) {
        maneuvers.push({
          ...m,
          type: MT.Continue,
          instruction: `Ponto intermediário: ${lowerFirst(m.instruction)}`,
          verbalAlert: 'Você está chegando ao ponto intermediário.',
          verbalPre: `Ponto intermediário. ${m.verbalPre ?? m.instruction}`,
        });
        return;
      }
      maneuvers.push(m);
    });
  });

  // Garante que cada manobra termina onde a próxima começa.
  for (let i = 0; i < maneuvers.length - 1; i++) {
    maneuvers[i].endShapeIndex = maneuvers[i + 1].beginShapeIndex;
  }

  const summary = trip.summary ?? {};
  const distance =
    summary.length !== undefined
      ? summary.length * unitMeters
      : maneuvers.reduce((acc, m) => acc + m.length, 0);
  const duration = summary.time ?? maneuvers.reduce((acc, m) => acc + m.time, 0);

  return {
    coords,
    path: {
      polyline: encodePolyline(coords, 6),
      maneuvers,
      distance,
      duration,
      source: 'valhalla',
      hasToll: !!summary.has_toll,
      hasHighway: !!summary.has_highway,
      hasFerry: !!summary.has_ferry,
    },
  };
}

/** Rotas praticamente iguais (distância e tempo a menos de 1%). */
export function isNearDuplicate(a: RoutePath, b: RoutePath): boolean {
  const dd = Math.abs(a.distance - b.distance) / Math.max(1, a.distance);
  const dt = Math.abs(a.duration - b.duration) / Math.max(1, a.duration);
  return dd < 0.01 && dt < 0.01;
}
