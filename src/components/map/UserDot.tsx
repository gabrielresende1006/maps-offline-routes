import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native';
import { memo, useMemo } from 'react';

import { colors } from '../../theme';

/** Bolinha azul com a posição atual do usuário (sem depender do GPS do MapLibre). */
function UserDotImpl({ lon, lat }: { lon: number; lat: number }) {
  const data = useMemo<GeoJSON.Feature>(
    () => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lon, lat] } }),
    [lon, lat],
  );
  return (
    <GeoJSONSource id="user-dot" data={data}>
      <Layer
        id="user-dot-halo"
        type="circle"
        paint={{ 'circle-radius': 16, 'circle-color': colors.primary, 'circle-opacity': 0.18 }}
      />
      <Layer
        id="user-dot-core"
        type="circle"
        paint={{
          'circle-radius': 7,
          'circle-color': colors.primary,
          'circle-stroke-color': '#FFFFFF',
          'circle-stroke-width': 2.5,
        }}
      />
    </GeoJSONSource>
  );
}

export const UserDot = memo(UserDotImpl);
