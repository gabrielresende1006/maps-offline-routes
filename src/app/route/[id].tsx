import { MaterialIcons } from '@expo/vector-icons';
import { Camera, Map } from '@maplibre/maplibre-react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { askExport } from '@/components/exportActions';
import { ManeuverIcon } from '@/components/ManeuverIcon';
import { MapTypeButton } from '@/components/map/MapTypeButton';
import { PointMarker, WaypointDot, type PointKind } from '@/components/map/PointMarker';
import { RouteLines } from '@/components/map/RouteLines';
import { OfflineMapCard } from '@/components/OfflineMapCard';
import {
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  SectionTitle,
  Segmented,
  Stat,
  TextField,
} from '@/components/ui';
import { useMapTypeStyle, useRouteMapStyle } from '@/hooks/useMapStyle';
import { useOnline } from '@/hooks/useOnline';
import { useRoute } from '@/hooks/useRoutes';
import { formatDistance, formatDuration, PROFILE_LABELS } from '@/lib/format';
import { bboxOf, bboxUnion } from '@/lib/geo';
import { decodePolyline } from '@/lib/polyline';
import { offlineMaps } from '@/services/offlineMaps';
import { computeBackward } from '@/services/routing';
import { deleteRoute, renameRoute, saveRoute } from '@/services/routesRepo';
import { useSettings } from '@/services/settings';
import { colors, radius, shadow } from '@/theme';
import type { Direction, SavedRoute } from '@/types';

const kindOf = (i: number, n: number): PointKind => (i === 0 ? 'start' : i === n - 1 ? 'end' : 'stop');
const dotOf = (i: number, n: number) => (i === 0 ? 'A' : i === n - 1 ? 'B' : String(i));

export default function RouteScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const route = useRoute(id);

  if (route === undefined) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }
  if (route === null) {
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: 'Rota' }} />
        <EmptyState icon="wrong-location" title="Rota não encontrada" text="Ela pode ter sido excluída.">
          <Button title="Voltar" onPress={() => router.back()} />
        </EmptyState>
      </View>
    );
  }
  return <RouteDetails route={route} />;
}

function RouteDetails({ route }: { route: SavedRoute }) {
  const { settings } = useSettings();
  const { online } = useOnline();
  const insets = useSafeAreaInsets();
  const { style: baseStyle, offline: usingOffline } = useRouteMapStyle(route, settings.mapStyle);
  const { style, satelliteOffline } = useMapTypeStyle(baseStyle, settings.mapType);
  const [dir, setDir] = useState<Direction>('forward');
  const [showSteps, setShowSteps] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [newName, setNewName] = useState(route.name);
  const [recalc, setRecalc] = useState(false);

  const forwardCoords = useMemo(() => decodePolyline(route.forward.polyline), [route.forward.polyline]);
  const backwardCoords = useMemo(() => decodePolyline(route.backward.polyline), [route.backward.polyline]);
  const path = dir === 'forward' ? route.forward : route.backward;
  const lines = useMemo(
    () => [{ key: dir, coords: dir === 'forward' ? forwardCoords : backwardCoords }],
    [dir, forwardCoords, backwardCoords],
  );
  // Só o primeiro valor é usado pela câmera.
  const initialView = useMemo(() => {
    const b = backwardCoords.length > 1 ? bboxUnion(bboxOf(forwardCoords), bboxOf(backwardCoords)) : bboxOf(forwardCoords);
    return { bounds: b, padding: { top: 40, right: 40, bottom: 40, left: 40 } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const n = route.waypoints.length;
  const ordered = dir === 'forward' ? route.waypoints.map((w, i) => ({ w, i })) : route.waypoints.map((w, i) => ({ w, i })).reverse();
  const stops = Math.max(0, n - 2);

  const startNav = (simulate: boolean) => {
    const go = () => router.push(`/navigate/${route.id}?dir=${dir}${simulate ? '&sim=1' : ''}`);
    if (!online && !route.offline?.complete && !simulate) {
      Alert.alert(
        route.offline ? 'Mapa offline incompleto' : 'Sem mapa offline',
        'Sem internet o mapa pode ficar em branco em alguns trechos. A linha da rota, as instruções e a voz funcionam normalmente.',
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Navegar mesmo assim', onPress: go },
        ],
      );
    } else {
      go();
    }
  };

  const confirmDelete = () =>
    Alert.alert('Excluir rota?', `"${route.name}" e o mapa offline dela serão apagados deste aparelho.`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Excluir',
        style: 'destructive',
        onPress: async () => {
          await offlineMaps.remove(route.id, { keepInfo: true }).catch(() => undefined);
          await deleteRoute(route.id);
          router.back();
        },
      },
    ]);

  const edit = () => {
    if (!online) {
      Alert.alert('Sem internet', 'Para alterar a rota é preciso buscar o caminho de novo, o que exige internet.');
      return;
    }
    router.push(`/planner?id=${route.id}`);
  };

  const doRename = async () => {
    const name = newName.trim();
    if (!name) return;
    await renameRoute(route.id, name);
    setRenameOpen(false);
  };

  const recomputeBackward = async () => {
    setRecalc(true);
    try {
      const backward = await computeBackward(
        settings.valhallaUrl,
        route.waypoints,
        route.profile,
        route.options,
        route.variant,
        forwardCoords,
      );
      await saveRoute({ ...route, backward, updatedAt: new Date().toISOString() });
      // A volta nova pode passar por ruas fora do mapa já baixado: baixa o que faltar.
      if (route.offline) {
        offlineMaps
          .start(route.id, { styleId: settings.mapStyle, corridorMeters: settings.corridorMeters })
          .catch(() => undefined);
      }
    } catch (e) {
      Alert.alert('Recalcular volta', (e as Error)?.message || 'Não foi possível calcular a volta.');
    } finally {
      setRecalc(false);
    }
  };

  return (
    <View style={styles.flex}>
      <Stack.Screen
        options={{
          title: route.name,
          headerRight: () => (
            <View style={styles.headerActions}>
              <IconButton icon="edit" label="Editar rota" bg="transparent" size={40} onPress={edit} />
              <IconButton icon="share" label="Exportar rota" bg="transparent" size={40} onPress={() => askExport([route])} />
              <IconButton
                icon="delete-outline"
                label="Excluir rota"
                bg="transparent"
                size={40}
                color={colors.danger}
                onPress={confirmDelete}
              />
            </View>
          ),
        }}
      />

      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
        <View style={styles.mapBox}>
          {style ? (
            <Map
              style={StyleSheet.absoluteFill}
              mapStyle={style}
              logo={false}
              attributionPosition={{ bottom: 6, left: 6 }}
              compassPosition={{ bottom: 8, right: 8 }}
              touchPitch={false}
            >
              <Camera initialViewState={initialView} />
              <RouteLines
                id="detail-route"
                lines={lines}
                color={dir === 'forward' ? colors.route : colors.routeBack}
                casingColor={dir === 'forward' ? colors.routeCasing : colors.routeBackCasing}
              />
              {route.waypoints.map((w, i) => (
                <PointMarker
                  key={`${w.id}:${i}`}
                  id={`wp-${w.id}-${i}`}
                  lon={w.lon}
                  lat={w.lat}
                  kind={kindOf(i, n)}
                  label={dotOf(i, n)}
                />
              ))}
            </Map>
          ) : (
            <ActivityIndicator color={colors.primary} style={StyleSheet.absoluteFill} />
          )}
          {usingOffline ? (
            <View style={styles.mapTag}>
              <MaterialIcons name="offline-pin" size={14} color={colors.nav} />
              <Text style={styles.mapTagText}>Mapa offline</Text>
            </View>
          ) : null}
          <MapTypeButton satelliteOffline={satelliteOffline} style={styles.typeBtn} />
        </View>

        <View style={styles.body}>
          <Pressable
            style={styles.titleRow}
            onPress={() => {
              setNewName(route.name);
              setRenameOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Renomear rota"
          >
            <Text style={styles.title} numberOfLines={2}>
              {route.name}
            </Text>
            <MaterialIcons name="edit" size={18} color={colors.textMuted} />
          </Pressable>
          <Text style={styles.subtitle}>
            {PROFILE_LABELS[route.profile]}
            {route.label ? ` · ${route.label}` : ''}
          </Text>

          <View style={{ marginTop: 14 }}>
            <Segmented
              options={[
                { value: 'forward', label: 'Ida (A → B)' },
                { value: 'backward', label: 'Volta (B → A)' },
              ]}
              value={dir}
              onChange={setDir}
              color={dir === 'forward' ? colors.primary : colors.nav}
            />
          </View>

          <Card style={styles.stats}>
            <Stat value={formatDistance(path.distance)} label="distância" />
            <Stat value={formatDuration(path.duration)} label="tempo estimado" />
            <Stat value={String(stops)} label={stops === 1 ? 'parada' : 'paradas'} />
          </Card>

          {dir === 'backward' && route.backward.source === 'mirror' ? (
            <View style={{ marginTop: 12, gap: 8 }}>
              <Banner
                icon="info-outline"
                tone="warning"
                text="Esta volta foi gerada no aparelho invertendo a ida e pode não respeitar ruas de mão única."
              />
              {online ? (
                <Button
                  small
                  variant="outline"
                  icon="refresh"
                  title="Recalcular volta online"
                  loading={recalc}
                  onPress={recomputeBackward}
                />
              ) : null}
            </View>
          ) : null}

          <View style={styles.navButtons}>
            <Button
              flex
              variant="nav"
              icon="navigation"
              title={dir === 'forward' ? 'Navegar ida' : 'Navegar volta'}
              onPress={() => startNav(false)}
            />
            <Button variant="outline" icon="play-circle-outline" title="Simular" onPress={() => startNav(true)} />
          </View>

          <SectionTitle>Mapa offline</SectionTitle>
          <OfflineMapCard route={route} online={online} />

          <SectionTitle>{dir === 'forward' ? 'Trajeto da ida' : 'Trajeto da volta'}</SectionTitle>
          <Card style={{ gap: 10 }}>
            {ordered.map(({ w, i }, k) => (
              <View key={`${w.id}-${i}`} style={styles.pointRow}>
                <WaypointDot kind={kindOf(i, n)} label={dotOf(i, n)} size={24} />
                <View style={styles.flex}>
                  <Text style={styles.pointName} numberOfLines={2}>
                    {w.name}
                  </Text>
                  <Text style={styles.pointRole}>
                    {k === 0 ? 'Saída' : k === ordered.length - 1 ? 'Chegada' : 'Parada'}
                  </Text>
                </View>
              </View>
            ))}
          </Card>

          <SectionTitle
            right={
              <Pressable onPress={() => setShowSteps((v) => !v)} hitSlop={8} style={styles.toggleSteps}>
                <Text style={styles.link}>{showSteps ? 'Ocultar' : 'Mostrar'}</Text>
                <MaterialIcons name={showSteps ? 'expand-less' : 'expand-more'} size={20} color={colors.primary} />
              </Pressable>
            }
          >
            {`Instruções (${path.maneuvers.length})`}
          </SectionTitle>
          {showSteps ? (
            <Card style={{ paddingVertical: 4 }}>
              {path.maneuvers.map((m, i) => (
                <View key={i} style={[styles.step, i > 0 && styles.stepBorder]}>
                  <ManeuverIcon type={m.type} size={24} color={colors.textSecondary} />
                  <View style={styles.flex}>
                    <Text style={styles.stepText}>{m.instruction}</Text>
                    {m.length > 0 ? <Text style={styles.stepMeta}>{formatDistance(m.length)}</Text> : null}
                  </View>
                </View>
              ))}
            </Card>
          ) : null}
        </View>
      </ScrollView>

      <Dialog
        visible={renameOpen}
        title="Renomear rota"
        onClose={() => setRenameOpen(false)}
        actions={
          <>
            <Button small variant="ghost" title="Cancelar" onPress={() => setRenameOpen(false)} />
            <Button small title="Salvar" onPress={doRename} disabled={!newName.trim()} />
          </>
        }
      >
        <TextField value={newName} onChangeText={setNewName} autoFocus maxLength={80} placeholder="Nome da rota" />
      </Dialog>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  mapBox: { height: 300, backgroundColor: '#E9EEF3' },
  mapTag: {
    position: 'absolute',
    top: 10,
    left: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.card,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    ...shadow(2),
  },
  mapTagText: { fontSize: 12, fontWeight: '700', color: colors.nav },
  typeBtn: { position: 'absolute', top: 10, right: 10 },
  body: { padding: 16 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flexShrink: 1, fontSize: 22, fontWeight: '700', color: colors.text },
  subtitle: { fontSize: 14, color: colors.textSecondary, marginTop: 4 },
  stats: { flexDirection: 'row', marginTop: 14, paddingVertical: 14 },
  navButtons: { flexDirection: 'row', gap: 10, marginTop: 16 },
  pointRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pointName: { fontSize: 15, color: colors.text },
  pointRole: { fontSize: 12, color: colors.textSecondary, marginTop: 1 },
  toggleSteps: { flexDirection: 'row', alignItems: 'center' },
  link: { color: colors.primary, fontWeight: '600' },
  step: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 },
  stepBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  stepText: { fontSize: 15, color: colors.text, lineHeight: 20 },
  stepMeta: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
});
