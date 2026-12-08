/**
 * Funções puras para manipular estilos MapLibre (JSON).
 * - localizeStyle: rótulos em português (name:pt) em vez de inglês.
 * - buildOfflineStyle: aponta tiles, sprites e fontes para arquivos locais.
 * - buildHybridStyle: foto de satélite com ruas e nomes por cima.
 */

export interface StyleLayer {
  id: string;
  type: string;
  source?: string;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface StyleJson {
  version: number;
  sources: Record<string, Record<string, unknown>>;
  layers: StyleLayer[];
  sprite?: unknown;
  glyphs?: string;
  [key: string]: unknown;
}

export const VECTOR_SOURCE_ID = 'openmaptiles';

function mapDeep(value: unknown, fn: (v: unknown) => unknown): unknown {
  const replaced = fn(value);
  if (replaced !== value) return replaced;
  if (Array.isArray(value)) return value.map((v) => mapDeep(v, fn));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = mapDeep(v, fn);
    return out;
  }
  return value;
}

/** Troca ["get","name_en"] por ["get","name:pt"] (com o nome local como reserva). */
export function localizeStyle<T extends StyleJson>(style: T, lang = 'pt'): T {
  return mapDeep(style, (v) => {
    if (Array.isArray(v) && v.length === 2 && v[0] === 'get' && v[1] === 'name_en') {
      return ['get', `name:${lang}`];
    }
    return v;
  }) as T;
}

/** Nome de fonte sem espaços, usado como nome de pasta local. */
export function fontAlias(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '');
}

/** Fontes (text-font) usadas pelas camadas do estilo. */
export function collectFonts(style: StyleJson): string[] {
  const fonts = new Set<string>();
  const visit = (v: unknown) => {
    if (typeof v === 'string') fonts.add(v);
    else if (Array.isArray(v)) v.forEach(visit);
  };
  for (const layer of style.layers) {
    const tf = layer.layout?.['text-font'];
    if (Array.isArray(tf)) {
      // pode ser ["Fonte"] ou ["literal", ["Fonte"]]
      if (tf[0] === 'literal') visit(tf[1]);
      else visit(tf);
    }
  }
  fonts.delete('literal');
  return [...fonts];
}

export interface OfflineStyleOptions {
  /** ex.: file:///.../tiles/{z}/{x}/{y}.pbf */
  tilesUrl: string;
  /** ex.: file:///.../sprites/ofm_f384/ofm (sem extensão) */
  spriteUrl?: string;
  /** ex.: file:///.../fonts/{fontstack}/{range}.pbf */
  glyphsUrl: string;
  maxzoom: number;
  attribution: string;
}

/**
 * Cria o estilo offline: mantém só a fonte vetorial (removendo relevo em
 * raster etc.), aponta para os arquivos baixados e troca os nomes das
 * fontes por versões sem espaço.
 */
export function buildOfflineStyle(style: StyleJson, opts: OfflineStyleOptions): StyleJson {
  // Cada camada passa a usar uma única fonte local (a primeira da lista).
  const localFonts = (list: unknown): unknown => {
    if (!Array.isArray(list)) return list;
    const first = list.find((v): v is string => typeof v === 'string');
    return first ? [fontAlias(first)] : list;
  };
  const layers = style.layers
    .filter((l) => !l.source || l.source === VECTOR_SOURCE_ID)
    .map((l) => {
      const tf = l.layout?.['text-font'];
      if (!Array.isArray(tf)) return l;
      const renamed = tf[0] === 'literal' ? ['literal', localFonts(tf[1])] : localFonts(tf);
      return { ...l, layout: { ...l.layout, 'text-font': renamed } };
    });
  const out: StyleJson = {
    ...style,
    sources: {
      [VECTOR_SOURCE_ID]: {
        type: 'vector',
        tiles: [opts.tilesUrl],
        minzoom: 0,
        maxzoom: opts.maxzoom,
        attribution: opts.attribution,
      },
    },
    glyphs: opts.glyphsUrl,
    layers,
  };
  if (opts.spriteUrl) out.sprite = opts.spriteUrl;
  else delete out.sprite;
  return out;
}

/** URL base do sprite (string) do estilo, se houver. */
export function spriteBaseUrl(style: StyleJson): string | undefined {
  if (typeof style.sprite === 'string') return style.sprite;
  if (Array.isArray(style.sprite) && style.sprite.length > 0) {
    const first = style.sprite[0] as { url?: string };
    return first?.url;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Mapa híbrido: foto de satélite com ruas e nomes por cima.
// ---------------------------------------------------------------------------

export const SATELLITE_SOURCE_ID = 'satellite';
export const SATELLITE_LAYER_ID = 'satellite';

export interface HybridOptions {
  /** Modelos de URL dos tiles da foto, ex.: https://.../tile/{z}/{y}/{x} */
  tiles: string[];
  attribution: string;
  /** Zoom máximo com foto; acima disso a última foto é ampliada. */
  maxzoom?: number;
  /** Opacidade das ruas sobre a foto (0–1). */
  roadOpacity?: number;
}

/**
 * Multiplica uma opacidade por `factor`, aceitando número, expressões
 * "interpolate"/"step" (só os valores de saída mudam) e funções antigas com
 * "stops". Outros formatos ficam como estão.
 */
export function scaleOpacity(value: unknown, factor: number): unknown {
  const scale = (v: unknown) => (typeof v === 'number' ? Math.round(v * factor * 1000) / 1000 : v);
  if (value === undefined || value === null) return scale(1);
  if (typeof value === 'number') return scale(value);
  if (Array.isArray(value)) {
    const op = value[0];
    // ["interpolate", tipo, entrada, z1, v1, z2, v2, ...] → saídas nos índices 4, 6, 8...
    if (op === 'interpolate' || op === 'interpolate-hcl' || op === 'interpolate-lab') {
      return value.map((v, i) => (i >= 4 && i % 2 === 0 ? scale(v) : v));
    }
    // ["step", entrada, v0, z1, v1, ...] → saídas nos índices 2, 4, 6...
    if (op === 'step') return value.map((v, i) => (i >= 2 && i % 2 === 0 ? scale(v) : v));
    return value;
  }
  if (value && typeof value === 'object' && Array.isArray((value as { stops?: unknown }).stops)) {
    const fn = value as { stops: unknown[] };
    return {
      ...fn,
      stops: fn.stops.map((s) => (Array.isArray(s) && s.length === 2 ? [s[0], scale(s[1])] : s)),
    };
  }
  return value;
}

/** Placas de rodovia (texto escuro sobre um ícone claro): ficam como estão. */
function isShield(layer: StyleLayer): boolean {
  return /shield/i.test(layer.id) || (layer['source-layer'] === 'transportation_name' && !!layer.layout?.['icon-image']);
}

/** Nomes em branco com contorno escuro, legíveis sobre a foto. */
function hybridLabel(layer: StyleLayer): StyleLayer {
  if (layer.layout?.['text-field'] === undefined || isShield(layer)) return layer;
  const water = layer['source-layer'] === 'water_name' || layer['source-layer'] === 'waterway';
  return {
    ...layer,
    paint: {
      ...layer.paint,
      'text-color': water ? '#CFE6FF' : '#FFFFFF',
      'text-halo-color': 'rgba(0, 0, 0, 0.8)',
      'text-halo-width': 1.4,
      'text-halo-blur': 0.4,
    },
  };
}

/**
 * Converte um estilo vetorial (online ou offline) em híbrido:
 * - a foto de satélite substitui o fundo, as áreas (água, parques, prédios) e o relevo;
 * - as ruas ficam semitransparentes e sem contorno, para a foto aparecer;
 * - limites, ícones e nomes continuam, com os nomes em branco e contorno escuro.
 * Sem foto (carregando ou sem internet), aparece um fundo escuro com as ruas e os nomes.
 */
export function buildHybridStyle(style: StyleJson, opts: HybridOptions): StyleJson {
  const roadOpacity = opts.roadOpacity ?? 0.6;
  const overlay: StyleLayer[] = [];
  for (const layer of style.layers) {
    const sourceLayer = layer['source-layer'];
    if (layer.type === 'line' && sourceLayer === 'transportation') {
      if (/casing/i.test(layer.id)) continue;
      overlay.push({
        ...layer,
        paint: { ...layer.paint, 'line-opacity': scaleOpacity(layer.paint?.['line-opacity'], roadOpacity) },
      });
    } else if (layer.type === 'line' && sourceLayer === 'boundary') {
      overlay.push(layer);
    } else if (layer.type === 'symbol') {
      overlay.push(hybridLabel(layer));
    } else if (layer.type === 'circle' || layer.type === 'heatmap') {
      overlay.push(layer);
    }
    // background, fill, fill-extrusion, raster, hillshade e as demais linhas
    // (rios, contornos de parques, pistas de aeroporto) ficam por baixo da foto: saem.
  }
  const used = new Set(overlay.map((l) => l.source).filter((s): s is string => typeof s === 'string'));
  const sources: StyleJson['sources'] = {};
  for (const [id, src] of Object.entries(style.sources)) if (used.has(id)) sources[id] = src;
  sources[SATELLITE_SOURCE_ID] = {
    type: 'raster',
    tiles: opts.tiles,
    tileSize: 256,
    minzoom: 0,
    maxzoom: opts.maxzoom ?? 18,
    attribution: opts.attribution,
  };
  return {
    ...style,
    sources,
    layers: [
      { id: 'hybrid-background', type: 'background', paint: { 'background-color': '#1E272C' } },
      { id: SATELLITE_LAYER_ID, type: 'raster', source: SATELLITE_SOURCE_ID },
      ...overlay,
    ],
  };
}
