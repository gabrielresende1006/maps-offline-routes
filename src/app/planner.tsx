import { MaterialIcons } from '@expo/vector-icons';
import {
  Camera,
  Map,
  type CameraRef,
  type InitialViewState,
  type PressEvent,
  type PressEventWithFeatures,
  type ViewStateChangeEvent,
} from '@maplibre/maplibre-react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PointMarker, WaypointDot, type PointKind } from '@/components/map/PointMarker';
import { RouteLines, type LineItem } from '@/components/map/RouteLines';
import { MapTypeButton } from '@/components/map/MapTypeButton';
import { UserDot } from '@/components/map/UserDot';
import { PlaceSearch, type PickedPlace, type SavedPlace } from '@/components/PlaceSearch';
import {
  Banner,
  Button,
  Chip,
  Dialog,
  EmptyState,
  IconButton,
  SectionTitle,
  Segmented,
  TextField,
  ToggleRow,
  type IconName,
  type SegmentOption,
} from '@/components/ui';
import { useMapTypeStyle, useOnlineMapStyle } from '@/hooks/useMapStyle';
import { useOnline } from '@/hooks/useOnline';
import { useRoute, useRoutes } from '@/hooks/useRoutes';
import { formatDistance, formatDuration, PROFILE_ICONS, PROFILE_LABELS } from '@/lib/format';
import { bboxOf, bboxUnion } from '@/lib/geo';
import { newId } from '@/lib/ids';
import { KIND_ZOOM } from '@/lib/places';
import { decodePolyline } from '@/lib/polyline';
import { mirrorPath } from '@/lib/reverse';
import { reverseGeocode } from '@/services/geocoding';
import { getCurrentLngLat, getQuickLngLat } from '@/services/location';
import { offlineMaps } from '@/services/offlineMaps';
import { computeBackward, searchRoutes, type RouteCandidate } from '@/services/routing';
import { saveRoute } from '@/services/routesRepo';
import { useSettings } from '@/services/settings';
import { colors, radius, shadow } from '@/theme';
import type { LngLat, RouteOptions, RoutePath, SavedRoute, TravelProfile, Waypoint } from '@/types';

interface Slot {
  key: string;
  point: Waypoint | null;
}

const MAX_POINTS = 10;
const BRAZIL: InitialViewState = { center: [-51.9253, -14.235], zoom: 3.2 };
const DEFAULT_OPTIONS: RouteOptions = { avoidTolls: false, avoidHighways: false, avoidFerries: false };

const PROFILE_OPTIONS: SegmentOption<TravelProfile>[] = (['auto', 'motorcycle', 'bicycle', 'pedestrian'] as const).map(
  (p) => ({ value: p, label: PROFILE_LABELS[p], icon: PROFILE_ICONS[p] }),
);

const emptySlot = (): Slot => ({ key: newId(), point: null });
const slotLabel = (i: number, n: number) => (i === 0 ? 'Saída' : i === n - 1 ? 'Chegada' : `Parada ${i}`);
const slotKind = (i: number, n: number): PointKind => (i === 0 ? 'start' : i === n - 1 ? 'end' : 'stop');
const slotDot = (i: number, n: number) => (i === 0 ? 'A' : i === n - 1 ? 'B' : String(i));
const coordName = (lat: number, lon: number) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
const MY_LOCATION = 'Minha localização';
const MAP_POINT = 'Ponto no mapa';
const shortName = (s: string) => s.split(' — ')[0].split(',')[0].trim();
/** Tipos de lugar com área: o mapa enquadra a área inteira (cidade, bairro, rua...). */
const AREA_KINDS = new Set(['street', 'postcode', 'neighborhood', 'city', 'region', 'state', 'country']);
const IS_COORDS = /^-?\d+(\.\d+)?, -?\d+(\.\d+)?$/;
const errorText = (e: unknown) => (e as Error)?.message || 'Não foi possível buscar rotas.';

const inputsKeyOf = (points: Pick<Waypoint, 'lat' | 'lon'>[], profile: TravelProfile, options: RouteOptions) =>
  JSON.stringify([points.map((p) => [p.lat.toFixed(6), p.lon.toFixed(6)]), profile, options]);

export default function PlannerScreen() {
  const { id: editId } = useLocalSearchParams<{ id?: string }>();
  const editRoute = useRoute(editId);
  if (editId && editRoute === undefined) {
    return (
      <View style={styles.mapLoading}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  if (editId && !editRoute) {
    return (
      <View style={styles.flex}>
        <Stack.Screen options={{ title: 'Editar rota' }} />
        <EmptyState icon="wrong-location" title="Rota não encontrada" text="Ela pode ter sido excluída.">
          <Button title="Voltar" onPress={() => router.back()} />
        </EmptyState>
      </View>
    );
  }
  return <PlannerView editRoute={editRoute ?? null} />;
}

function PlannerView({ editRoute }: { editRoute: SavedRoute | null }) {
  const editId = editRoute?.id;
  const { settings } = useSettings();
  const { online } = useOnline();
  const baseStyle = useOnlineMapStyle(settings.mapStyle);
  const { style: mapStyle, satelliteOffline } = useMapTypeStyle(baseStyle, settings.mapType);
  const { routes } = useRoutes();
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const cameraRef = useRef<CameraRef>(null);

  // Na edição, o estado começa com a rota salva (pontos, opções e o caminho atual).
  const [slots, setSlots] = useState<Slot[]>(() =>
    editRoute
      ? editRoute.waypoints.map((w) => ({ key: w.id || newId(), point: { ...w } }))
      : [emptySlot(), emptySlot()],
  );
  const [profile, setProfile] = useState<TravelProfile>(editRoute?.profile ?? 'auto');
  const [options, setOptions] = useState<RouteOptions>(() => ({ ...DEFAULT_OPTIONS, ...editRoute?.options }));
  const [candidates, setCandidates] = useState<RouteCandidate[]>(() =>
    editRoute
      ? [
          {
            key: 'saved',
            label: editRoute.label ?? 'Rota salva',
            variant: editRoute.variant,
            path: editRoute.forward,
            coords: decodePolyline(editRoute.forward.polyline),
          },
        ]
      : [],
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(editRoute ? 'saved' : null);
  const [resultKey, setResultKey] = useState(() =>
    editRoute
      ? inputsKeyOf(editRoute.waypoints, editRoute.profile, { ...DEFAULT_OPTIONS, ...editRoute.options })
      : '',
  );
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ lngLat: LngLat; name: string | null } | null>(null);
  const [searchSlot, setSearchSlot] = useState<string | null>(null);
  const [pickTarget, setPickTarget] = useState<string | null>(null);
  const [myLoc, setMyLoc] = useState<LngLat | null>(null);
  const [locating, setLocating] = useState(false);
  const [initialCenter, setInitialCenter] = useState<LngLat | null | undefined>(editRoute ? null : undefined);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState(editRoute?.name ?? '');
  const [nameTouched, setNameTouched] = useState(false);
  const [downloadOffline, setDownloadOffline] = useState(editRoute ? !!editRoute.offline : true);
  const [saving, setSaving] = useState(false);
  const [exploreOpen, setExploreOpen] = useState(false);
  /** Centro e zoom atuais do mapa (a busca prefere lugares perto daqui). */
  const [view, setView] = useState<{ center: LngLat; zoom: number } | null>(null);

  const requestRef = useRef(0);
  const attemptedRef = useRef(resultKey);

  const cam = useCallback((fn: (c: CameraRef) => unknown) => {
    const c = cameraRef.current;
    if (!c) return;
    try {
      Promise.resolve(fn(c)).catch(() => undefined);
    } catch {
      // mapa ainda não está pronto
    }
  }, []);

  const fitLines = useCallback(
    (lines: LngLat[][]) => {
      const valid = lines.filter((l) => l.length > 1);
      if (valid.length === 0) return;
      let b = bboxOf(valid[0]);
      for (const l of valid.slice(1)) b = bboxUnion(b, bboxOf(l));
      cam((c) => c.fitBounds(b, { padding: { top: 80, right: 50, bottom: 50, left: 50 }, duration: 900 }));
    },
    [cam],
  );

  // ---- Inicialização: rota nova começa na localização atual (se já houver permissão) ----
  useEffect(() => {
    if (editId) return;
    let alive = true;
    const timeout = setTimeout(() => alive && setInitialCenter((c) => (c === undefined ? null : c)), 900);
    getQuickLngLat().then((p) => {
      if (!alive) return;
      clearTimeout(timeout);
      setInitialCenter((c) => (c === undefined ? p : c));
      if (!p) return;
      setMyLoc(p);
      const key = newId();
      setSlots((prev) => {
        if (prev[0].point) return prev;
        const next = [...prev];
        next[0] = { key, point: { id: key, lon: p[0], lat: p[1], name: MY_LOCATION } };
        return next;
      });
      nameLater(key, p[1], p[0]);
    });
    return () => {
      alive = false;
      clearTimeout(timeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId]);

  const initialView = useMemo<InitialViewState | null>(() => {
    if (initialCenter === undefined) return null;
    if (editRoute && candidates[0]?.coords.length) {
      return { bounds: bboxOf(candidates[0].coords), padding: { top: 60, right: 40, bottom: 40, left: 40 } };
    }
    return initialCenter ? { center: initialCenter, zoom: 13 } : BRAZIL;
    // Só o primeiro valor importa (a câmera lê isso uma vez).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCenter === undefined]);

  // ---- Pontos ----
  const filled = useMemo(() => slots.map((s) => s.point).filter((p): p is Waypoint => !!p), [slots]);
  const ready = !!slots[0]?.point && !!slots[slots.length - 1]?.point && filled.length >= 2;
  const inputsKey = useMemo(() => (ready ? inputsKeyOf(filled, profile, options) : ''), [ready, filled, profile, options]);

  function nameLater(key: string, lat: number, lon: number) {
    reverseGeocode(settings.photonUrl, lat, lon).then((name) => {
      setSlots((prev) =>
        prev.map((s) =>
          s.key === key && s.point && s.point.lat === lat && s.point.lon === lon
            ? {
                ...s,
                point: { ...s.point, name: name ?? (s.point.name === MAP_POINT ? coordName(lat, lon) : s.point.name) },
              }
            : s,
        ),
      );
    });
  }

  const setSlotPoint = useCallback((key: string, lat: number, lon: number, name: string) => {
    setSlots((prev) => prev.map((s) => (s.key === key ? { ...s, point: { id: s.key, lat, lon, name } } : s)));
  }, []);

  const flyTo = useCallback(
    (p: LngLat, zoom = 15) => cam((c) => c.flyTo({ center: p, zoom, duration: 1100 })),
    [cam],
  );

  const assignToSlot = (key: string, lat: number, lon: number, name: string | null) => {
    setSlotPoint(key, lat, lon, name ?? MAP_POINT);
    if (!name) nameLater(key, lat, lon);
  };

  const onPick = (p: PickedPlace) => {
    if (!searchSlot) return;
    setSlotPoint(searchSlot, p.lat, p.lon, p.name);
    setSearchSlot(null);
    flyTo([p.lon, p.lat]);
  };

  const onUseMyLocation = async () => {
    const key = searchSlot;
    setSearchSlot(null);
    if (!key) return;
    setLocating(true);
    const p = await getCurrentLngLat();
    setLocating(false);
    if (!p) {
      Alert.alert('Localização', 'Não foi possível obter sua localização. Verifique se o GPS e a permissão estão ativos.');
      return;
    }
    setMyLoc(p);
    setSlotPoint(key, p[1], p[0], MY_LOCATION);
    nameLater(key, p[1], p[0]);
    flyTo(p);
  };

  /** Pesquisa no mapa: enquadra o lugar e oferece usá-lo como saída, parada ou chegada. */
  const focusPlace = (p: PickedPlace) => {
    setExploreOpen(false);
    setPickTarget(null);
    const lngLat: LngLat = [p.lon, p.lat];
    const kind = p.kind ?? 'poi';
    const b = p.bbox;
    if (b && AREA_KINDS.has(kind) && (b[2] - b[0] > 0.003 || b[3] - b[1] > 0.003)) {
      cam((c) => c.fitBounds(b, { padding: { top: 90, right: 50, bottom: 140, left: 50 }, duration: 1200 }));
    } else {
      flyTo(lngLat, KIND_ZOOM[kind]);
    }
    setPending({ lngLat, name: p.name });
  };

  const onRegionDidChange = useCallback((e: NativeSyntheticEvent<ViewStateChangeEvent>) => {
    const { center, zoom } = e.nativeEvent;
    setView({ center, zoom });
  }, []);

  const centerOnMe = async () => {
    setLocating(true);
    const p = await getCurrentLngLat();
    setLocating(false);
    if (!p) {
      Alert.alert('Localização', 'Não foi possível obter sua localização. Verifique se o GPS e a permissão estão ativos.');
      return;
    }
    setMyLoc(p);
    flyTo(p);
  };

  const onMapPress = useCallback(
    (e: NativeSyntheticEvent<PressEvent>) => {
      if ((e.nativeEvent as PressEventWithFeatures).features?.length) return;
      const lngLat = e.nativeEvent.lngLat;
      if (pickTarget) {
        assignToSlot(pickTarget, lngLat[1], lngLat[0], null);
        setPickTarget(null);
        return;
      }
      setPending({ lngLat, name: null });
      if (online) {
        reverseGeocode(settings.photonUrl, lngLat[1], lngLat[0]).then((name) =>
          setPending((cur) => (cur && cur.lngLat === lngLat ? { ...cur, name: name ?? coordName(lngLat[1], lngLat[0]) } : cur)),
        );
      } else {
        setPending({ lngLat, name: coordName(lngLat[1], lngLat[0]) });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pickTarget, online, settings.photonUrl],
  );

  const applyPending = (as: 'start' | 'stop' | 'end') => {
    if (!pending) return;
    const [lon, lat] = pending.lngLat;
    const name = pending.name;
    setPending(null);
    if (as === 'stop') {
      if (slots.length >= MAX_POINTS) {
        Alert.alert('Paradas', `Use no máximo ${MAX_POINTS - 2} paradas.`);
        return;
      }
      const slot = emptySlot();
      setSlots((prev) => [...prev.slice(0, -1), slot, prev[prev.length - 1]]);
      assignToSlot(slot.key, lat, lon, name);
      return;
    }
    const key = as === 'start' ? slots[0].key : slots[slots.length - 1].key;
    assignToSlot(key, lat, lon, name);
  };

  const onDragEnd = useCallback(
    (key: string, lngLat: LngLat) => {
      setSlotPoint(key, lngLat[1], lngLat[0], MAP_POINT);
      nameLater(key, lngLat[1], lngLat[0]);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setSlotPoint, online, settings.photonUrl],
  );

  const addStop = () => {
    if (slots.length >= MAX_POINTS) {
      Alert.alert('Paradas', `Use no máximo ${MAX_POINTS - 2} paradas.`);
      return;
    }
    const slot = emptySlot();
    setSlots((prev) => [...prev.slice(0, -1), slot, prev[prev.length - 1]]);
    setSearchSlot(slot.key);
  };

  const removeSlot = (key: string) =>
    setSlots((prev) => {
      if (prev.length > 2) return prev.filter((s) => s.key !== key);
      return prev.map((s) => (s.key === key ? { ...s, point: null } : s));
    });

  const moveUp = (index: number) =>
    setSlots((prev) => {
      if (index <= 0) return prev;
      const next = [...prev];
      [next[index - 1], next[index]] = [next[index], next[index - 1]];
      return next;
    });

  const reverseSlots = () => setSlots((prev) => [...prev].reverse());

  // ---- Busca de rotas ----
  const runSearch = useCallback(async () => {
    if (!inputsKey) return;
    attemptedRef.current = inputsKey;
    const id = ++requestRef.current;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await searchRoutes(settings.valhallaUrl, filled, profile, options);
      if (id !== requestRef.current) return;
      setCandidates(res);
      setSelectedKey(res[0]?.key ?? null);
      setResultKey(inputsKey);
      setPending(null);
      fitLines(res.map((c) => c.coords));
    } catch (e) {
      if (id !== requestRef.current) return;
      setCandidates([]);
      setSelectedKey(null);
      setSearchError(errorText(e));
    } finally {
      if (id === requestRef.current) setSearching(false);
    }
  }, [inputsKey, settings.valhallaUrl, filled, profile, options, fitLines]);

  useEffect(() => {
    if (!inputsKey || !online || inputsKey === attemptedRef.current) return;
    const t = setTimeout(runSearch, 700);
    return () => clearTimeout(t);
  }, [inputsKey, online, runSearch]);

  // Quando só há um ponto, centraliza nele.
  const onlyPoint = filled.length === 1 ? filled[0] : null;
  useEffect(() => {
    if (onlyPoint) flyTo([onlyPoint.lon, onlyPoint.lat], 14);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlyPoint?.lat, onlyPoint?.lon]);

  const stale = !!inputsKey && resultKey !== inputsKey;
  const selected = candidates.find((c) => c.key === selectedKey) ?? null;
  const lineItems = useMemo<LineItem[]>(
    () => (stale ? [] : candidates.map((c) => ({ key: c.key, coords: c.coords }))),
    [candidates, stale],
  );

  // ---- Salvar ----
  const openSave = () => {
    if (!selected) return;
    if (!editRoute && !nameTouched) {
      const first = filled[0];
      const last = filled[filled.length - 1];
      setSaveName(`${shortName(first.name)} → ${shortName(last.name)}`);
    }
    setSaveOpen(true);
  };

  const save = async () => {
    if (!selected || saving) return;
    setSaving(true);
    try {
      let backward: RoutePath;
      try {
        backward = await computeBackward(
          settings.valhallaUrl,
          filled,
          profile,
          options,
          selected.variant,
          selected.coords,
        );
      } catch {
        // Sem resposta do servidor: inverte a ida no próprio aparelho.
        backward = mirrorPath(selected.path);
      }
      const now = new Date().toISOString();
      const route: SavedRoute = {
        id: editRoute?.id ?? newId(),
        name: saveName.trim() || 'Minha rota',
        profile,
        options,
        variant: selected.variant,
        label: selected.label,
        // "Minha localização" não faz sentido depois: guarda as coordenadas.
        waypoints: filled.map((w) => ({
          ...w,
          name: w.name === MY_LOCATION || w.name === MAP_POINT ? coordName(w.lat, w.lon) : w.name,
        })),
        forward: selected.path,
        backward,
        createdAt: editRoute?.createdAt ?? now,
        updatedAt: now,
      };
      if (editRoute?.offline) {
        const sameGeometry =
          editRoute.forward.polyline === route.forward.polyline &&
          editRoute.backward.polyline === route.backward.polyline;
        if (sameGeometry && downloadOffline) route.offline = editRoute.offline;
        else await offlineMaps.remove(route.id, { keepInfo: true }).catch(() => undefined);
      }
      await saveRoute(route);
      if (downloadOffline && online && !route.offline?.complete) {
        offlineMaps
          .start(route.id, { styleId: settings.mapStyle, corridorMeters: settings.corridorMeters })
          .catch(() => undefined);
      }
      setSaveOpen(false);
      if (editRoute) router.back();
      else router.replace(`/route/${route.id}`);
    } catch (e) {
      Alert.alert('Salvar rota', (e as Error)?.message || 'Não foi possível salvar a rota.');
    } finally {
      setSaving(false);
    }
  };

  // ---- Voltar cancela o modo "escolher no mapa" ----
  useEffect(() => {
    if (!pickTarget && !pending) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setPickTarget(null);
      setPending(null);
      return true;
    });
    return () => sub.remove();
  }, [pickTarget, pending]);

  const n = slots.length;
  const searchIndex = searchSlot ? slots.findIndex((s) => s.key === searchSlot) : -1;
  const pickIndex = pickTarget ? slots.findIndex((s) => s.key === pickTarget) : -1;
  const near = useMemo(() => (myLoc ? { lat: myLoc[1], lon: myLoc[0] } : null), [myLoc]);
  const mapNear = useMemo(
    () => (view ? { lat: view.center[1], lon: view.center[0] } : near),
    [view, near],
  );
  const savedPlaces = useMemo<SavedPlace[]>(() => {
    const seen = new Set<string>();
    const out: SavedPlace[] = [];
    for (const r of routes) {
      for (const w of r.waypoints) {
        if (!w.name || IS_COORDS.test(w.name)) continue;
        const key = `${w.lat.toFixed(5)},${w.lon.toFixed(5)}|${w.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ key, lat: w.lat, lon: w.lon, name: w.name });
      }
    }
    return out;
  }, [routes]);
  const fastest = candidates.length ? Math.min(...candidates.map((c) => c.path.duration)) : 0;

  const optionChips: { key: keyof RouteOptions; label: string; icon: IconName }[] =
    profile === 'auto' || profile === 'motorcycle'
      ? [
          { key: 'avoidTolls', label: 'Evitar pedágios', icon: 'toll' },
          { key: 'avoidHighways', label: 'Evitar rodovias', icon: 'add-road' },
          { key: 'avoidFerries', label: 'Evitar balsas', icon: 'directions-boat' },
        ]
      : [{ key: 'avoidFerries', label: 'Evitar balsas', icon: 'directions-boat' }];

  return (
    <View style={styles.flex}>
      <Stack.Screen options={{ title: editId ? 'Editar rota' : 'Nova rota' }} />

      {/* ---------- Mapa ---------- */}
      <View style={styles.flex}>
        {mapStyle && initialView ? (
          <Map
            style={StyleSheet.absoluteFill}
            mapStyle={mapStyle}
            logo={false}
            attributionPosition={{ bottom: 24, left: 8 }}
            compassPosition={{ top: 70, left: 14 }}
            onPress={onMapPress}
            onLongPress={onMapPress}
            onRegionDidChange={onRegionDidChange}
          >
            <Camera ref={cameraRef} initialViewState={initialView} />
            <RouteLines id="plan-routes" lines={lineItems} selectedKey={selectedKey} onSelect={setSelectedKey} />
            {myLoc ? <UserDot lon={myLoc[0]} lat={myLoc[1]} /> : null}
            {slots.map((s, i) =>
              s.point ? (
                <PointMarker
                  key={`${s.key}:${slotKind(i, n)}:${slotDot(i, n)}`}
                  id={s.key}
                  lon={s.point.lon}
                  lat={s.point.lat}
                  kind={slotKind(i, n)}
                  label={slotDot(i, n)}
                  draggable
                  onDragEnd={onDragEnd}
                />
              ) : null,
            )}
            {pending ? <PointMarker key="pending" id="pending" lon={pending.lngLat[0]} lat={pending.lngLat[1]} kind="pending" /> : null}
          </Map>
        ) : (
          <View style={styles.mapLoading}>
            <ActivityIndicator color={colors.primary} />
            <Text style={styles.mapLoadingText}>Carregando mapa…</Text>
          </View>
        )}

        {pickIndex >= 0 ? (
          <View style={styles.pickBanner}>
            <MaterialIcons name="touch-app" size={20} color={colors.primaryDark} />
            <Text style={styles.pickText}>Toque no mapa para definir: {slotLabel(pickIndex, n)}</Text>
            <Pressable onPress={() => setPickTarget(null)} hitSlop={10} accessibilityLabel="Cancelar">
              <MaterialIcons name="close" size={22} color={colors.primaryDark} />
            </Pressable>
          </View>
        ) : null}

        {pickIndex < 0 ? (
          <Pressable
            style={({ pressed }) => [styles.searchBar, pressed && { opacity: 0.85 }]}
            onPress={() => setExploreOpen(true)}
            accessibilityRole="search"
            accessibilityLabel="Pesquisar no mapa"
          >
            <MaterialIcons name="search" size={22} color={colors.textSecondary} />
            <Text style={styles.searchText} numberOfLines={1}>
              Pesquisar rua, CEP, cidade, lugar…
            </Text>
          </Pressable>
        ) : null}

        <IconButton
          icon={locating ? 'gps-not-fixed' : 'my-location'}
          label="Minha localização"
          elevated
          onPress={centerOnMe}
          style={styles.locateBtn}
          color={colors.primary}
        />
        <MapTypeButton satelliteOffline={satelliteOffline} style={styles.typeBtn} />

        {pending ? (
          <View style={styles.pendingCard}>
            <View style={styles.pendingHead}>
              <MaterialIcons name="place" size={20} color={colors.primary} />
              <Text style={styles.pendingName} numberOfLines={2}>
                {pending.name ?? 'Buscando endereço…'}
              </Text>
              <Pressable onPress={() => setPending(null)} hitSlop={10} accessibilityLabel="Fechar">
                <MaterialIcons name="close" size={22} color={colors.textSecondary} />
              </Pressable>
            </View>
            <View style={styles.pendingActions}>
              <Button small flex variant="secondary" title="Saída" onPress={() => applyPending('start')} />
              <Button small flex variant="secondary" title="Parada" onPress={() => applyPending('stop')} />
              <Button small flex variant="secondary" title="Chegada" onPress={() => applyPending('end')} />
            </View>
          </View>
        ) : null}
      </View>

      {/* ---------- Painel ---------- */}
      <View style={[styles.panel, { maxHeight: winH * 0.5 }]}>
        <ScrollView
          contentContainerStyle={[styles.panelContent, { paddingBottom: insets.bottom + 16 }]}
          keyboardShouldPersistTaps="handled"
        >
          {!online ? (
            <Banner icon="wifi-off" tone="warning" text="Sem internet: não é possível buscar rotas agora." />
          ) : null}

          <View style={styles.pointsHeader}>
            <Text style={styles.panelTitle}>Pontos da rota</Text>
            <Pressable
              onPress={reverseSlots}
              style={styles.linkBtn}
              accessibilityRole="button"
              accessibilityLabel="Inverter saída e chegada"
            >
              <MaterialIcons name="swap-vert" size={20} color={colors.primary} />
              <Text style={styles.linkText}>Inverter</Text>
            </Pressable>
          </View>

          {slots.map((s, i) => (
            <View key={s.key} style={styles.slotRow}>
              <WaypointDot kind={slotKind(i, n)} label={slotDot(i, n)} size={24} />
              <Pressable
                style={styles.slotField}
                onPress={() => setSearchSlot(s.key)}
                accessibilityRole="button"
                accessibilityLabel={`${slotLabel(i, n)}: ${s.point?.name ?? 'não definida'}`}
              >
                <Text style={[styles.slotText, !s.point && styles.slotPlaceholder]} numberOfLines={1}>
                  {s.point?.name ?? `Escolher ${slotLabel(i, n).toLowerCase()}`}
                </Text>
              </Pressable>
              {i > 0 ? (
                <Pressable onPress={() => moveUp(i)} hitSlop={8} accessibilityLabel="Mover para cima">
                  <MaterialIcons name="arrow-upward" size={20} color={colors.textSecondary} />
                </Pressable>
              ) : (
                <View style={{ width: 20 }} />
              )}
              {n > 2 || s.point ? (
                <Pressable onPress={() => removeSlot(s.key)} hitSlop={8} accessibilityLabel="Remover ponto">
                  <MaterialIcons name="close" size={20} color={colors.textSecondary} />
                </Pressable>
              ) : (
                <View style={{ width: 20 }} />
              )}
            </View>
          ))}

          <Pressable
            onPress={addStop}
            style={styles.addStop}
            accessibilityRole="button"
            disabled={n >= MAX_POINTS}
          >
            <MaterialIcons name="add-circle-outline" size={20} color={n >= MAX_POINTS ? colors.textMuted : colors.primary} />
            <Text style={[styles.linkText, n >= MAX_POINTS && { color: colors.textMuted }]}>Adicionar parada</Text>
          </Pressable>
          <Text style={styles.hint}>Dica: toque no mapa para marcar um ponto; segure e arraste um marcador para ajustar.</Text>

          <SectionTitle>Como você vai</SectionTitle>
          <Segmented options={PROFILE_OPTIONS} value={profile} onChange={setProfile} />
          <View style={styles.chips}>
            {optionChips.map((o) => (
              <Chip
                key={o.key}
                label={o.label}
                icon={o.icon}
                selected={options[o.key]}
                onPress={() => setOptions((prev) => ({ ...prev, [o.key]: !prev[o.key] }))}
              />
            ))}
          </View>

          <SectionTitle
            right={
              ready && online && !searching ? (
                <Pressable onPress={runSearch} hitSlop={8} accessibilityLabel="Buscar rotas novamente">
                  <MaterialIcons name="refresh" size={22} color={colors.primary} />
                </Pressable>
              ) : null
            }
          >
            Rotas
          </SectionTitle>

          {!ready ? (
            <Text style={styles.hint}>Escolha a saída e a chegada para ver as rotas.</Text>
          ) : searching || (stale && online && !searchError) ? (
            <View style={styles.searching}>
              <ActivityIndicator color={colors.primary} />
              <Text style={styles.searchingText}>Buscando rotas e alternativas…</Text>
            </View>
          ) : searchError ? (
            <View style={{ gap: 10 }}>
              <Banner icon="error-outline" tone="danger" text={searchError} />
              <Button small variant="outline" icon="refresh" title="Tentar de novo" onPress={runSearch} disabled={!online} />
            </View>
          ) : stale ? (
            <Text style={styles.hint}>Conecte-se à internet para buscar as rotas.</Text>
          ) : (
            <View style={{ gap: 10 }}>
              {candidates.map((c) => {
                const sel = c.key === selectedKey;
                const extra = c.path.duration - fastest;
                return (
                  <Pressable
                    key={c.key}
                    onPress={() => setSelectedKey(c.key)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: sel }}
                    style={[styles.candidate, sel && styles.candidateSel]}
                  >
                    <View style={styles.flex}>
                      <View style={styles.candTop}>
                        <Text style={[styles.candTime, sel && { color: colors.primary }]}>
                          {formatDuration(c.path.duration)}
                        </Text>
                        {extra >= 60 ? <Text style={styles.candExtra}>+{formatDuration(extra)}</Text> : null}
                      </View>
                      <Text style={styles.candMeta}>
                        {formatDistance(c.path.distance)} · {c.label}
                      </Text>
                      {c.path.hasToll || c.path.hasHighway || c.path.hasFerry ? (
                        <View style={styles.flags}>
                          {c.path.hasToll ? <Flag text="Pedágio" /> : null}
                          {c.path.hasHighway ? <Flag text="Rodovia" /> : null}
                          {c.path.hasFerry ? <Flag text="Balsa" /> : null}
                        </View>
                      ) : null}
                    </View>
                    <MaterialIcons
                      name={sel ? 'radio-button-checked' : 'radio-button-unchecked'}
                      size={24}
                      color={sel ? colors.primary : colors.textMuted}
                    />
                  </Pressable>
                );
              })}
              {candidates.length === 1 && candidates[0].key !== 'saved' ? (
                <Text style={styles.hint}>Nenhuma alternativa diferente encontrada para estes pontos.</Text>
              ) : null}
            </View>
          )}

          <Button
            icon="save"
            title={editRoute ? 'Salvar alterações' : 'Salvar rota'}
            onPress={openSave}
            disabled={!selected || stale || searching}
            style={{ marginTop: 18 }}
          />
        </ScrollView>
      </View>

      <PlaceSearch
        visible={searchIndex >= 0}
        title={searchIndex >= 0 ? slotLabel(searchIndex, n) : ''}
        photonUrl={settings.photonUrl}
        online={online}
        near={mapNear}
        zoom={view?.zoom}
        saved={savedPlaces}
        onClose={() => setSearchSlot(null)}
        onPick={onPick}
        onUseMyLocation={onUseMyLocation}
        onPickOnMap={() => {
          setPickTarget(searchSlot);
          setSearchSlot(null);
          setPending(null);
        }}
      />

      <PlaceSearch
        visible={exploreOpen}
        mode="explore"
        title="Pesquisar no mapa"
        photonUrl={settings.photonUrl}
        online={online}
        near={mapNear}
        zoom={view?.zoom}
        saved={savedPlaces}
        onClose={() => setExploreOpen(false)}
        onPick={focusPlace}
        onUseMyLocation={() => {
          setExploreOpen(false);
          centerOnMe();
        }}
      />

      <Dialog
        visible={saveOpen}
        title={editRoute ? 'Salvar alterações' : 'Salvar rota'}
        onClose={() => !saving && setSaveOpen(false)}
        actions={
          <>
            <Button small variant="ghost" title="Cancelar" onPress={() => setSaveOpen(false)} disabled={saving} />
            <Button small icon="save" title="Salvar" onPress={save} loading={saving} />
          </>
        }
      >
        <TextField
          label="Nome da rota"
          value={saveName}
          onChangeText={(t) => {
            setSaveName(t);
            setNameTouched(true);
          }}
          placeholder="Ex.: Casa → Trabalho"
          maxLength={80}
          autoFocus
        />
        <View style={styles.saveToggle}>
          <ToggleRow
            icon="download-for-offline"
            title="Baixar mapa para usar offline"
            subtitle={`Faixa de ${formatDistance(settings.corridorMeters)} para cada lado da rota (ida e volta).`}
            value={downloadOffline}
            onValueChange={setDownloadOffline}
            disabled={!online}
          />
        </View>
        <Text style={styles.hint}>
          {saving ? 'Calculando a volta (B → A)…' : 'A volta (B → A) também é calculada e salva, respeitando a mão das ruas.'}
        </Text>
      </Dialog>
    </View>
  );
}

function Flag({ text }: { text: string }) {
  return (
    <View style={styles.flag}>
      <Text style={styles.flagText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  mapLoading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#E9EEF3' },
  mapLoadingText: { color: colors.textSecondary },
  locateBtn: { position: 'absolute', right: 14, top: 14 },
  typeBtn: { position: 'absolute', right: 14, top: 68 },
  searchBar: {
    position: 'absolute',
    top: 14,
    left: 14,
    right: 70,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    ...shadow(4),
  },
  searchText: { flex: 1, color: colors.textMuted, fontSize: 15 },
  pickBanner: {
    position: 'absolute',
    top: 14,
    left: 14,
    right: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    ...shadow(3),
  },
  pickText: { flex: 1, color: colors.primaryDark, fontWeight: '600' },
  pendingCard: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 28,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 12,
    gap: 10,
    ...shadow(6),
  },
  pendingHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pendingName: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  pendingActions: { flexDirection: 'row', gap: 8 },
  panel: {
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    marginTop: -16,
    ...shadow(10),
  },
  panelContent: { padding: 16, paddingTop: 18 },
  pointsHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  panelTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
  linkBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6 },
  linkText: { color: colors.primary, fontWeight: '600', fontSize: 15 },
  slotRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 4 },
  slotField: {
    flex: 1,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
  },
  slotText: { fontSize: 15, color: colors.text },
  slotPlaceholder: { color: colors.textMuted },
  addStop: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 10, alignSelf: 'flex-start' },
  hint: { fontSize: 13, color: colors.textSecondary, lineHeight: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  searching: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  searchingText: { color: colors.textSecondary },
  candidate: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  candidateSel: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  candTop: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  candTime: { fontSize: 18, fontWeight: '700', color: colors.text },
  candExtra: { fontSize: 13, color: colors.warningDark, fontWeight: '600' },
  candMeta: { fontSize: 14, color: colors.textSecondary, marginTop: 2 },
  flags: { flexDirection: 'row', gap: 6, marginTop: 6 },
  flag: { backgroundColor: colors.warningSoft, borderRadius: radius.sm, paddingHorizontal: 8, paddingVertical: 2 },
  flagText: { fontSize: 12, color: colors.warningDark, fontWeight: '600' },
  saveToggle: { marginHorizontal: -16 },
});
