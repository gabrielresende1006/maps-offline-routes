/** Coordenada no formato GeoJSON: [longitude, latitude]. */
export type LngLat = [number, number];

/** Caixa delimitadora: [oeste, sul, leste, norte]. */
export type BBox = [number, number, number, number];

export type TravelProfile = 'auto' | 'motorcycle' | 'bicycle' | 'pedestrian';

export type Direction = 'forward' | 'backward';

export interface Waypoint {
  id: string;
  lat: number;
  lon: number;
  name: string;
}

export interface RouteOptions {
  avoidTolls: boolean;
  avoidHighways: boolean;
  avoidFerries: boolean;
}

/**
 * Variação usada para pedir rotas diferentes ao Valhalla quando ele não
 * devolve alternativas (por exemplo, rotas com pontos intermediários).
 */
export type RouteVariant =
  | 'default'
  | 'shortest'
  | 'noHighways'
  | 'noTolls'
  | 'bikePaths'
  | 'flat';

export interface Maneuver {
  /** Tipo de manobra do Valhalla (1 = início, 10 = direita, 15 = esquerda, 26 = rotatória...). */
  type: number;
  instruction: string;
  verbalAlert?: string;
  verbalPre?: string;
  verbalPost?: string;
  streetNames?: string[];
  beginShapeIndex: number;
  endShapeIndex: number;
  /** metros */
  length: number;
  /** segundos */
  time: number;
  roundaboutExitCount?: number;
  bearingAfter?: number;
}

export interface RoutePath {
  /** Polyline codificada com precisão 6 (padrão do Valhalla). */
  polyline: string;
  maneuvers: Maneuver[];
  /** metros */
  distance: number;
  /** segundos */
  duration: number;
  /** 'valhalla' = calculada pelo servidor; 'mirror' = gerada no aparelho invertendo a ida. */
  source: 'valhalla' | 'mirror';
  hasToll?: boolean;
  hasHighway?: boolean;
  hasFerry?: boolean;
}

export interface OfflineMapInfo {
  /** URL (com versão) dos tiles usados no download. */
  tileTemplate: string;
  tileMaxZoom: number;
  attribution: string;
  styleId: MapStyleId;
  bufferMeters: number;
  totalTiles: number;
  downloadedTiles: number;
  bytes: number;
  complete: boolean;
  updatedAt: string;
}

export interface SavedRoute {
  id: string;
  name: string;
  profile: TravelProfile;
  options: RouteOptions;
  variant: RouteVariant;
  /** Rótulo da rota escolhida ("Mais rápida", "Alternativa 1"...). */
  label?: string;
  /** [saída, ...paradas, chegada] */
  waypoints: Waypoint[];
  forward: RoutePath;
  backward: RoutePath;
  createdAt: string;
  updatedAt: string;
  /** Dados do mapa offline (somente neste aparelho, não vai para o JSON exportado). */
  offline?: OfflineMapInfo;
}

export type MapStyleId = 'liberty' | 'bright' | 'positron';

/** 'standard' = mapa desenhado; 'hybrid' = foto de satélite com ruas e nomes por cima. */
export type MapType = 'standard' | 'hybrid';

/** Navegação: 'route' = o mapa gira com a rota (inclinado); 'next' = próximo ponto sempre para cima (plano). */
export type NavOrientation = 'route' | 'next';

export interface AppSettings {
  valhallaUrl: string;
  photonUrl: string;
  mapStyle: MapStyleId;
  mapType: MapType;
  navOrientation: NavOrientation;
  voiceEnabled: boolean;
  speechRate: number;
  autoReroute: boolean;
  offRouteMeters: number;
  corridorMeters: number;
}
