import {
  classifyPlace,
  filterParams,
  parseCoordinates,
  type LatLon,
  type PhotonProperties,
  type PlaceFilter,
  type PlaceKind,
} from '../lib/places';
import { fetchJson, Throttle, trimSlash } from './http';

/** Busca de lugares com o Photon (gratuito, baseado no OpenStreetMap). */
export interface Place {
  id: string;
  name: string;
  subtitle: string;
  lat: number;
  lon: number;
  kind: PlaceKind;
  /** Categoria em português ("Rua", "Bairro", "Farmácia"...). */
  category: string;
  osmKey?: string;
  osmValue?: string;
  /** Área do lugar [oeste, sul, leste, norte], quando o Photon informa. */
  bbox?: [number, number, number, number];
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: PhotonProperties;
}

const photonThrottle = new Throttle(350);

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

/** O Photon informa a área como [oeste, norte, leste, sul]. */
function extentToBBox(extent: unknown): Place['bbox'] {
  if (!Array.isArray(extent) || extent.length !== 4 || !extent.every((v) => Number.isFinite(v))) return undefined;
  const [w, n, e, s] = extent as number[];
  return [Math.min(w, e), Math.min(s, n), Math.max(w, e), Math.max(s, n)];
}

function featureToPlace(f: PhotonFeature, i: number): Place | null {
  const c = f.geometry?.coordinates;
  if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
  const p = f.properties ?? {};
  const cls = classifyPlace(p);
  const street = str(p.street);
  const number = str(p.housenumber);
  const streetLine = street ? (number ? `${street}, ${number}` : street) : undefined;
  const name = str(p.name) ?? streetLine ?? str(p.city) ?? 'Local sem nome';
  const big = cls.kind === 'city' || cls.kind === 'region' || cls.kind === 'state' || cls.kind === 'country';
  const parts = [
    name === streetLine ? undefined : streetLine,
    big ? undefined : (str(p.district) ?? str(p.locality)),
    cls.kind === 'state' || cls.kind === 'country' ? undefined : str(p.city),
    cls.kind === 'country' ? undefined : str(p.state),
    big ? str(p.country) : undefined,
  ].filter((x): x is string => !!x && x !== name);
  const subtitle = [...new Set(parts)].join(', ');
  return {
    id: `${p.osm_type ?? 'x'}${p.osm_id ?? i}-${i}`,
    name,
    subtitle,
    lat: c[1],
    lon: c[0],
    kind: cls.kind,
    category: cls.category,
    osmKey: cls.osmKey,
    osmValue: cls.osmValue,
    bbox: extentToBBox(p.extent),
  };
}

/** Junta resultados repetidos (ex.: vários trechos da mesma rua no mesmo bairro). */
function dedupe(places: Place[]): Place[] {
  const seen = new Set<string>();
  return places.filter((pl) => {
    const key = `${pl.kind}|${pl.name.toLowerCase()}|${pl.subtitle.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface SearchOptions {
  /** Prefere resultados perto deste ponto (ex.: centro do mapa). */
  near?: { lat: number; lon: number } | null;
  /** Zoom do mapa: quanto maior, mais a busca prefere o que está perto. */
  zoom?: number;
  filter?: PlaceFilter;
  limit?: number;
  signal?: AbortSignal;
}

/** Busca ruas, endereços, CEPs, bairros, cidades, estados, países e estabelecimentos. */
export async function searchPlaces(baseUrl: string, query: string, opts: SearchOptions = {}): Promise<Place[]> {
  const q = query.trim();
  if (q.length < 3) return [];
  let url = `${trimSlash(baseUrl)}/api/?q=${encodeURIComponent(q)}&limit=${opts.limit ?? 15}&lang=default`;
  if (opts.near) {
    url += `&lat=${opts.near.lat.toFixed(5)}&lon=${opts.near.lon.toFixed(5)}`;
    if (opts.zoom !== undefined && Number.isFinite(opts.zoom)) {
      url += `&zoom=${Math.round(Math.min(18, Math.max(4, opts.zoom)))}`;
    }
  }
  url += filterParams(opts.filter ?? 'all');
  const json = await fetchJson<{ features?: PhotonFeature[] }>(url, {
    throttle: photonThrottle,
    signal: opts.signal,
    timeoutMs: 12000,
  });
  return dedupe((json.features ?? []).map(featureToPlace).filter((p): p is Place => !!p));
}

/** Nome legível para um ponto tocado no mapa (ou null se não achar). */
export async function reverseGeocode(baseUrl: string, lat: number, lon: number): Promise<string | null> {
  try {
    const url = `${trimSlash(baseUrl)}/reverse?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}&limit=1&lang=default`;
    const json = await fetchJson<{ features?: PhotonFeature[] }>(url, { throttle: photonThrottle, timeoutMs: 10000 });
    const place = json.features?.[0] ? featureToPlace(json.features[0], 0) : null;
    if (!place) return null;
    return place.subtitle ? `${place.name} — ${place.subtitle.split(', ')[0]}` : place.name;
  } catch {
    return null;
  }
}

/**
 * Abre um link curto de mapa (ex.: maps.app.goo.gl, compartilhado pelo WhatsApp)
 * e lê as coordenadas do endereço final.
 */
export async function resolveMapLink(link: string, signal?: AbortSignal): Promise<LatLon | null> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(link.trim(), { signal: controller.signal });
    const fromUrl = res.url ? parseCoordinates(res.url) : null;
    if (fromUrl) return fromUrl;
    // Algumas páginas só trazem as coordenadas no conteúdo.
    const html = await res.text();
    const m =
      html.match(/!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/) ??
      html.match(/center=(-?\d{1,3}\.\d+)(?:%2C|,)(-?\d{1,3}\.\d+)/) ??
      html.match(/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/);
    if (!m) return null;
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
