import { GeoJSONSource, Layer, type LineLayerSpecification } from '@maplibre/maplibre-react-native';
import { memo, useMemo } from 'react';

import { colors } from '../../theme';
import type { LngLat } from '../../types';

export interface LineItem {
  key: string;
  coords: LngLat[];
}

const LAYOUT: LineLayerSpecification['layout'] = { 'line-join': 'round', 'line-cap': 'round' };
const HITBOX = { top: 14, right: 14, bottom: 14, left: 14 };

interface Props {
  /** id único da fonte no mapa */
  id: string;
  lines: LineItem[];
  /** Linha destacada; sem seleção todas são desenhadas como principais. */
  selectedKey?: string | null;
  color?: string;
  casingColor?: string;
  /** largura (px) da linha no zoom 16 */
  width?: number;
  onSelect?: (key: string) => void;
}

/**
 * Desenha uma ou mais rotas (a escolhida por cima, as alternativas em cinza).
 * Memorizado: só redesenha quando as linhas ou a seleção mudam.
 */
function RouteLinesImpl({
  id,
  lines,
  selectedKey,
  color = colors.route,
  casingColor = colors.routeCasing,
  width = 8,
  onSelect,
}: Props) {
  const data = useMemo<GeoJSON.FeatureCollection>(() => {
    const isSel = (k: string) => !selectedKey || k === selectedKey;
    const ordered = [...lines]
      .filter((l) => l.coords.length >= 2)
      .sort((a, b) => Number(isSel(a.key)) - Number(isSel(b.key)));
    return {
      type: 'FeatureCollection',
      features: ordered.map((l) => ({
        type: 'Feature',
        properties: { key: l.key, sel: isSel(l.key) ? 1 : 0 },
        geometry: { type: 'LineString', coordinates: l.coords },
      })),
    };
  }, [lines, selectedKey]);

  const lineWidth: LineLayerSpecification['paint'] = {
    'line-color': ['case', ['==', ['get', 'sel'], 1], color, colors.routeAlt],
    'line-width': ['interpolate', ['linear'], ['zoom'], 6, width * 0.4, 12, width * 0.7, 16, width, 19, width * 1.6],
  };
  const casing: LineLayerSpecification['paint'] = {
    'line-color': ['case', ['==', ['get', 'sel'], 1], casingColor, colors.routeAltCasing],
    'line-width': [
      'interpolate',
      ['linear'],
      ['zoom'],
      6,
      width * 0.4 + 2,
      12,
      width * 0.7 + 3,
      16,
      width + 4,
      19,
      width * 1.6 + 5,
    ],
  };

  return (
    <GeoJSONSource
      id={id}
      data={data}
      hitbox={onSelect ? HITBOX : undefined}
      onPress={
        onSelect
          ? (e) => {
              const key = e.nativeEvent.features?.[0]?.properties?.key;
              if (typeof key === 'string') {
                e.stopPropagation();
                onSelect(key);
              }
            }
          : undefined
      }
    >
      <Layer id={`${id}-casing`} type="line" layout={LAYOUT} paint={casing} />
      <Layer id={`${id}-line`} type="line" layout={LAYOUT} paint={lineWidth} />
    </GeoJSONSource>
  );
}

export const RouteLines = memo(RouteLinesImpl);
