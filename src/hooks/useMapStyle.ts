import { useEffect, useMemo, useRef, useState } from 'react';

import { getOnlineStyle, hybridStyleOf } from '../services/mapStyle';
import { offlineMaps } from '../services/offlineMaps';
import type { MapStyleId, MapType, SavedRoute } from '../types';
import { useOnline } from './useOnline';

/** Estilo do mapa online (string JSON ou URL); null enquanto carrega. */
export function useOnlineMapStyle(id: MapStyleId): string | null {
  const [style, setStyle] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getOnlineStyle(id).then((s) => alive && setStyle(s));
    return () => {
      alive = false;
    };
  }, [id]);
  return style;
}

/**
 * Estilo para mostrar uma rota salva: usa os arquivos offline quando a rota
 * tem mapa baixado; senão, o mapa online.
 */
export function useRouteMapStyle(
  route: SavedRoute | null | undefined,
  fallbackId: MapStyleId,
): { style: string | null; offline: boolean } {
  const online = useOnlineMapStyle(route?.offline?.styleId ?? fallbackId);
  const [offlineStyle, setOfflineStyle] = useState<string | null | undefined>(undefined);
  const key = route ? `${route.id}:${route.offline?.updatedAt ?? ''}:${(route.offline?.downloadedTiles ?? 0) > 0}` : '';

  useEffect(() => {
    if (!route) return;
    let alive = true;
    offlineMaps
      .getOfflineStyle(route)
      .then((s) => alive && setOfflineStyle(s))
      .catch(() => alive && setOfflineStyle(null));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!route || offlineStyle === undefined) return { style: null, offline: false };
  if (offlineStyle) return { style: offlineStyle, offline: true };
  return { style: online, offline: false };
}

/**
 * Internet "estável": a primeira leitura vale na hora; depois, só muda quando
 * o novo estado dura alguns segundos (evita trocar o mapa a cada oscilação do sinal).
 */
function useStableOnline(delayMs = 4000): boolean {
  const { online, known } = useOnline();
  const raw = online || !known;
  const [stable, setStable] = useState(raw);
  const settled = useRef(false);
  useEffect(() => {
    if (raw === stable) {
      if (known) settled.current = true;
      return;
    }
    const t = setTimeout(
      () => {
        settled.current = true;
        setStable(raw);
      },
      settled.current ? delayMs : 0,
    );
    return () => clearTimeout(t);
  }, [raw, stable, known, delayMs]);
  return stable;
}

/**
 * Aplica o tipo de mapa (padrão ou híbrido) ao estilo.
 * O híbrido precisa de internet para as fotos: sem conexão, volta ao mapa
 * padrão (que funciona com os mapas offline) e avisa com `satelliteOffline`.
 */
export function useMapTypeStyle(
  style: string | null,
  type: MapType,
): { style: string | null; hybrid: boolean; satelliteOffline: boolean } {
  const online = useStableOnline();
  const wantHybrid = type === 'hybrid';
  const hybrid = useMemo(
    () => (wantHybrid && online && style ? hybridStyleOf(style) : null),
    [wantHybrid, online, style],
  );
  return { style: hybrid ?? style, hybrid: !!hybrid, satelliteOffline: wantHybrid && !online };
}
