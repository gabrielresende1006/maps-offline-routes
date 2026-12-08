import { ViewAnnotation } from '@maplibre/maplibre-react-native';
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { colors } from '../../theme';
import type { LngLat } from '../../types';

export type PointKind = 'start' | 'stop' | 'end' | 'pending';

export function kindColor(kind: PointKind): string {
  switch (kind) {
    case 'start':
      return colors.start;
    case 'end':
      return colors.end;
    case 'stop':
      return colors.stop;
    default:
      return colors.primary;
  }
}

/** Bolinha com letra/número usada no mapa e nas listas (A = saída, 1..n = paradas, B = chegada). */
export function WaypointDot({ kind, label, size = 26 }: { kind: PointKind; label?: string; size?: number }) {
  return (
    <View
      style={[
        styles.dot,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: kindColor(kind) },
      ]}
    >
      <Text style={[styles.label, { fontSize: size * 0.48 }]}>{label ?? ''}</Text>
    </View>
  );
}

interface Props {
  id: string;
  lon: number;
  lat: number;
  kind: PointKind;
  label?: string;
  draggable?: boolean;
  onDragEnd?: (id: string, lngLat: LngLat) => void;
}

/**
 * Marcador de ponto no mapa. Usa só Views simples (sem fonte de ícones),
 * porque no Android o conteúdo vira uma imagem estática.
 */
function PointMarkerImpl({ id, lon, lat, kind, label, draggable, onDragEnd }: Props) {
  return (
    <ViewAnnotation
      id={id}
      lngLat={[lon, lat]}
      anchor="center"
      draggable={draggable}
      onDragEnd={onDragEnd ? (e) => onDragEnd(id, e.nativeEvent.lngLat) : undefined}
    >
      {kind === 'pending' ? (
        <View style={styles.pendingOuter}>
          <View style={styles.pendingInner} />
        </View>
      ) : (
        <View style={styles.markerWrap}>
          <WaypointDot kind={kind} label={label} size={30} />
        </View>
      )}
    </ViewAnnotation>
  );
}

export const PointMarker = memo(PointMarkerImpl);

const styles = StyleSheet.create({
  dot: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
  },
  label: { color: '#FFFFFF', fontWeight: '800', includeFontPadding: false, textAlign: 'center' },
  markerWrap: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  pendingOuter: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(26,115,232,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingInner: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.primary,
    borderWidth: 3,
    borderColor: '#FFFFFF',
  },
});
