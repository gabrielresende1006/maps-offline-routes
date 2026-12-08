import { MaterialCommunityIcons, MaterialIcons } from '@expo/vector-icons';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useDownloadProgress } from '../hooks/useDownloadProgress';
import { formatDistance, formatDuration, PROFILE_ICONS, PROFILE_LABELS } from '../lib/format';
import { colors, radius, shadow } from '../theme';
import type { Direction, SavedRoute } from '../types';
import { WaypointDot } from './map/PointMarker';
import { Button, ProgressBar } from './ui';

export function offlineSummary(
  route: SavedRoute,
  progress: { total: number; done: number } | undefined,
  active: boolean,
): { text: string; color: string; icon: 'offline-pin' | 'cloud-download' | 'cloud-off' | 'warning-amber'; pct?: number } {
  if (active) {
    const pct = progress && progress.total > 0 ? progress.done / progress.total : 0;
    return { text: `Baixando mapa… ${Math.floor(pct * 100)}%`, color: colors.primary, icon: 'cloud-download', pct };
  }
  const info = route.offline;
  if (!info) return { text: 'Sem mapa offline', color: colors.textMuted, icon: 'cloud-off' };
  if (info.complete) return { text: 'Mapa offline pronto', color: colors.nav, icon: 'offline-pin' };
  const pct = info.totalTiles > 0 ? info.downloadedTiles / info.totalTiles : 0;
  return { text: `Mapa offline incompleto (${Math.floor(pct * 100)}%)`, color: colors.warningDark, icon: 'warning-amber', pct };
}

interface Props {
  route: SavedRoute;
  onOpen: (route: SavedRoute) => void;
  onNavigate: (route: SavedRoute, dir: Direction) => void;
  onLongPress?: (route: SavedRoute) => void;
}

function RouteCardImpl({ route, onOpen, onNavigate, onLongPress }: Props) {
  const { progress, active } = useDownloadProgress(route.id);
  const off = offlineSummary(route, progress, active);
  const first = route.waypoints[0];
  const last = route.waypoints[route.waypoints.length - 1];
  const stops = Math.max(0, route.waypoints.length - 2);

  return (
    <Pressable
      onPress={() => onOpen(route)}
      onLongPress={onLongPress ? () => onLongPress(route) : undefined}
      accessibilityRole="button"
      accessibilityLabel={`Rota ${route.name}`}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.92 }]}
    >
      <View style={styles.header}>
        <View style={styles.profile}>
          <MaterialCommunityIcons name={PROFILE_ICONS[route.profile]} size={22} color={colors.primary} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.name} numberOfLines={1}>
            {route.name}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {formatDistance(route.forward.distance)} · {formatDuration(route.forward.duration)} ·{' '}
            {PROFILE_LABELS[route.profile]}
          </Text>
        </View>
        <MaterialIcons name="chevron-right" size={24} color={colors.textMuted} />
      </View>

      <View style={styles.points}>
        <View style={styles.pointRow}>
          <WaypointDot kind="start" label="A" size={20} />
          <Text style={styles.pointText} numberOfLines={1}>
            {first?.name || 'Saída'}
          </Text>
        </View>
        {stops > 0 ? (
          <Text style={styles.stops}>
            {stops} {stops === 1 ? 'parada' : 'paradas'}
          </Text>
        ) : null}
        <View style={styles.pointRow}>
          <WaypointDot kind="end" label="B" size={20} />
          <Text style={styles.pointText} numberOfLines={1}>
            {last?.name || 'Chegada'}
          </Text>
        </View>
      </View>

      <View style={styles.offline}>
        <MaterialIcons name={off.icon} size={16} color={off.color} />
        <Text style={[styles.offlineText, { color: off.color }]}>{off.text}</Text>
      </View>
      {active ? <ProgressBar value={off.pct ?? 0} /> : null}

      <View style={styles.actions}>
        <Button
          small
          flex
          variant="nav"
          icon="navigation"
          title="Ida (A → B)"
          onPress={() => onNavigate(route, 'forward')}
        />
        <Button
          small
          flex
          variant="secondary"
          icon="u-turn-left"
          title="Volta (B → A)"
          onPress={() => onNavigate(route, 'backward')}
        />
      </View>
    </Pressable>
  );
}

export const RouteCard = memo(RouteCardImpl);

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 16,
    gap: 12,
    ...shadow(2),
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  profile: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontSize: 17, fontWeight: '700', color: colors.text },
  meta: { fontSize: 14, color: colors.textSecondary, marginTop: 2 },
  points: { gap: 6, paddingLeft: 2 },
  pointRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pointText: { flex: 1, fontSize: 14, color: colors.text },
  stops: { fontSize: 12, color: colors.textSecondary, marginLeft: 30 },
  offline: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  offlineText: { fontSize: 13, fontWeight: '600' },
  actions: { flexDirection: 'row', gap: 10 },
});
