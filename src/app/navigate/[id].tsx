import { MaterialIcons } from '@expo/vector-icons';
import {
  Camera,
  GeoJSONSource,
  Images,
  Layer,
  Map,
  type CameraRef,
  type InitialViewState,
  type SymbolLayerSpecification,
  type ViewStateChangeEvent,
} from '@maplibre/maplibre-react-native';
import { useKeepAwake } from 'expo-keep-awake';
import * as Location from 'expo-location';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ManeuverIcon } from '@/components/ManeuverIcon';
import { MapTypeButton } from '@/components/map/MapTypeButton';
import { PointMarker, type PointKind } from '@/components/map/PointMarker';
import { RouteLines } from '@/components/map/RouteLines';
import { Button, Dialog, EmptyState, IconButton } from '@/components/ui';
import { useMapTypeStyle, useRouteMapStyle } from '@/hooks/useMapStyle';
import { useOnline } from '@/hooks/useOnline';
import { useRoute } from '@/hooks/useRoutes';
import { Announcer } from '@/lib/announcer';
import { formatClock, formatDistance, formatDuration, PROFILE_SIM_SPEED } from '@/lib/format';
import { angleDiff, bearing, pointAtDistance } from '@/lib/geo';
import { isDestinationType, streetOf } from '@/lib/maneuvers';
import {
  NavigationSession,
  nextPointAhead,
  prepareRoute,
  routeBearingAt,
  spliceDetour,
  type Fix,
  type NavProgress,
  type PreparedRoute,
} from '@/lib/navEngine';
import { RouteSimulator } from '@/lib/simulator';
import { ensureLocationPermission } from '@/services/location';
import { routeFromHere } from '@/services/routing';
import { useSettings } from '@/services/settings';
import { speak, stopSpeaking } from '@/services/speech';
import { colors, radius, shadow } from '@/theme';
import type { Direction, LngLat, NavOrientation, SavedRoute, TravelProfile } from '@/types';

const PUCK_IMAGES = { puck: require('../../../assets/images/puck.png') };

const PUCK_LAYOUT: SymbolLayerSpecification['layout'] = {
  'icon-image': 'puck',
  'icon-rotate': ['get', 'bearing'],
  'icon-rotation-alignment': 'map',
  'icon-pitch-alignment': 'map',
  'icon-allow-overlap': true,
  'icon-ignore-placement': true,
  'icon-size': 1.1,
};

const SIM_SPEEDS = [1, 2, 4, 8];
const REROUTE_COOLDOWN_MS = 20000;
/** O desvio volta para a rota um pouco à frente do ponto mais próximo (evita retornos). */
const REJOIN_AHEAD_M = 150;

function navZoom(profile: TravelProfile, speed: number, distanceToNext: number) {
  let z: number;
  if (profile === 'pedestrian') z = 18;
  else if (profile === 'bicycle') z = 17.3;
  else if (speed > 25) z = 15.3;
  else if (speed > 16) z = 15.9;
  else if (speed > 9) z = 16.4;
  else z = 16.9;
  if (distanceToNext > 0 && distanceToNext < 120) z += 0.4;
  return z;
}

/** Metros por ponto de tela no zoom 0 (tiles de 512), no equador. */
const M_PER_DP_Z0 = 78271.517;

/** Zoom para `meters` caberem em `dp` pontos da tela, na latitude `lat`. */
function zoomToFit(meters: number, dp: number, lat: number) {
  return Math.log2((M_PER_DP_Z0 * Math.cos((lat * Math.PI) / 180) * dp) / Math.max(1, meters));
}

/** Direção inicial do mapa (antes do primeiro sinal de GPS). */
function initialBearing(route: PreparedRoute, mode: NavOrientation) {
  if (mode === 'next') {
    const target = nextPointAhead(route, 0);
    const start = route.coords[0];
    if (target && start) return bearing(start, target.point);
  }
  return routeBearingAt(route, 0, 30);
}

const kindOf = (i: number, n: number): PointKind => (i === 0 ? 'start' : i === n - 1 ? 'end' : 'stop');
const dotOf = (i: number, n: number) => (i === 0 ? 'A' : i === n - 1 ? 'B' : String(i));

export default function NavigateScreen() {
  const { id, dir, sim } = useLocalSearchParams<{ id: string; dir?: string; sim?: string }>();
  const route = useRoute(id);

  if (route === undefined) {
    return (
      <View style={[styles.center, { backgroundColor: colors.bg }]}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }
  if (route === null) {
    return (
      <View style={[styles.center, { backgroundColor: colors.bg }]}>
        <EmptyState icon="wrong-location" title="Rota não encontrada" text="Ela pode ter sido excluída.">
          <Button title="Voltar" onPress={() => router.back()} />
        </EmptyState>
      </View>
    );
  }
  return (
    <NavigationView
      key={`${route.id}-${dir}-${sim}`}
      initialRoute={route}
      direction={dir === 'backward' ? 'backward' : 'forward'}
      simulate={sim === '1'}
    />
  );
}

function NavigationView({
  initialRoute,
  direction,
  simulate,
}: {
  initialRoute: SavedRoute;
  direction: Direction;
  simulate: boolean;
}) {
  useKeepAwake();
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const { settings, update } = useSettings();
  const { online } = useOnline();

  // A rota é "congelada" ao abrir a tela: atualizações no banco (ex.: download do mapa) não reiniciam a navegação.
  const [route] = useState(initialRoute);
  const { style: baseStyle } = useRouteMapStyle(route, settings.mapStyle);
  const { style, satelliteOffline } = useMapTypeStyle(baseStyle, settings.mapType);
  const [engine] = useState(() => {
    const prepared = prepareRoute(direction === 'backward' ? initialRoute.backward : initialRoute.forward);
    return {
      prepared,
      session: new NavigationSession(prepared, { offRouteMeters: settings.offRouteMeters }),
      announcer: new Announcer(initialRoute.profile),
      simulator: simulate ? new RouteSimulator(prepared, PROFILE_SIM_SPEED[initialRoute.profile]) : null,
    };
  });
  const [activeRoute, setActiveRoute] = useState<PreparedRoute>(engine.prepared);

  const [progress, setProgress] = useState<NavProgress | null>(null);
  const [rejoin, setRejoin] = useState<{ point: LngLat; distance: number } | null>(null);
  const [gps, setGps] = useState<'waiting' | 'ok' | 'denied' | 'error'>(simulate ? 'ok' : 'waiting');
  const [muted, setMuted] = useState(!settings.voiceEnabled);
  const [following, setFollowing] = useState(true);
  const [overview, setOverview] = useState(false);
  const [rerouting, setRerouting] = useState(false);
  const [arrivedOpen, setArrivedOpen] = useState(false);
  const [simSpeed, setSimSpeed] = useState(1);
  const [paused, setPaused] = useState(false);
  const [panelH, setPanelH] = useState(120);
  /** Rumo atual da câmera (para a agulha da bússola). */
  const [camBearing, setCamBearing] = useState(() => initialBearing(engine.prepared, settings.navOrientation));
  const [orientHint, setOrientHint] = useState<string | null>(null);
  /** Hora da última posição (para a previsão de chegada). */
  const [clock, setClock] = useState(0);

  const cameraRef = useRef<CameraRef>(null);
  // Valores lidos dentro dos callbacks de GPS (sem recriar a assinatura do GPS).
  const live = useRef({ muted, following, online, settings, winH, panelH, topInset: insets.top });
  useEffect(() => {
    live.current = { muted, following, online, settings, winH, panelH, topInset: insets.top };
  });
  const reroutingRef = useRef(false);
  const lastRerouteRef = useRef(0);
  const lastProgressRef = useRef<NavProgress | null>(null);
  const firstFixRef = useRef(true);
  const arrivedRef = useRef(false);

  const cam = useCallback((fn: (c: CameraRef) => unknown) => {
    const c = cameraRef.current;
    if (!c) return;
    try {
      Promise.resolve(fn(c)).catch(() => undefined);
    } catch {
      // mapa ainda não está pronto
    }
  }, []);

  const followCamera = useCallback(
    (p: NavProgress, duration = 1000, modeOverride?: NavOrientation) => {
      const { winH: h, panelH: ph, settings: s, topInset } = live.current;
      const next = (modeOverride ?? s.navOrientation) === 'next';
      let zoom = navZoom(route.profile, p.speed, p.distanceToNext);
      if (next && p.nextPointDistance > 0) {
        // O próximo ponto aparece no alto da tela: o zoom se ajusta à distância até ele.
        const puckY = h * 0.7 - ph / 2;
        const room = Math.max(140, puckY - (topInset + 170));
        zoom = Math.max(13, Math.min(zoom + 0.6, zoomToFit(p.nextPointDistance, room * 0.85, p.displayPoint[1])));
      }
      cam((c) =>
        c.easeTo({
          center: p.displayPoint,
          // Próximo ponto para cima: mapa plano apontando para a próxima manobra;
          // senão o mapa gira com a rota, inclinado.
          bearing: next ? p.nextPointBearing : p.displayBearing,
          pitch: next ? 0 : 55,
          zoom,
          padding: next
            ? { top: h * 0.4, bottom: ph, left: 0, right: 0 }
            : { top: h * 0.42, bottom: 0, left: 0, right: 0 },
          duration,
          easing: 'linear',
        }),
      );
    },
    [cam, route.profile],
  );

  const say = useCallback((text: string | null | undefined, interrupt = true) => {
    const { muted: m, settings: s } = live.current;
    if (!text || m) return;
    speak(text, { rate: s.speechRate, interrupt });
  }, []);

  const tryReroute = useCallback(
    (p: NavProgress, fix: Fix) => {
      const { settings: s, online: on } = live.current;
      const session = engine.session;
      if (!s.autoReroute || !on || reroutingRef.current) return;
      if (Date.now() - lastRerouteRef.current < REROUTE_COOLDOWN_MS) return;
      reroutingRef.current = true;
      lastRerouteRef.current = Date.now();
      setRerouting(true);

      const current = session.route;
      const near = session.rejoinPoint(p.userPoint);
      const joinAlong = Math.min(current.total, near.along + REJOIN_AHEAD_M);
      const target = pointAtDistance(current.coords, current.cum, joinAlong).point;
      routeFromHere(s.valhallaUrl, p.userPoint, fix.course ?? null, target, route.profile, route.options)
        .then((detour) => {
          // Se o usuário voltou sozinho para a rota enquanto calculava, mantém a rota atual.
          if (!lastProgressRef.current?.offRoute) return;
          const spliced = spliceDetour(current, detour.coords, detour.path.maneuvers, joinAlong);
          session.setRoute(spliced, 0);
          engine.announcer.reset();
          setActiveRoute(spliced);
          setRejoin(null);
          say('Rota recalculada.');
        })
        .catch(() => undefined)
        .finally(() => {
          reroutingRef.current = false;
          setRerouting(false);
        });
    },
    [engine, route.profile, route.options, say],
  );

  const onFix = useCallback(
    (fix: Fix) => {
      const session = engine.session;
      const p = session.update(fix);
      lastProgressRef.current = p;
      setProgress(p);
      setClock(Date.now());
      setGps('ok');

      const maneuvers = session.route.maneuvers;
      const text = engine.announcer.update(p, maneuvers);
      if (firstFixRef.current) {
        firstFixRef.current = false;
        const start = maneuvers[0];
        const intro = p.offRoute ? null : (start?.verbalPre ?? start?.instruction ?? null);
        say([intro, text].filter(Boolean).join(' '));
      } else {
        say(text);
      }

      if (p.offRoute) {
        const r = session.rejoinPoint(p.userPoint);
        setRejoin({ point: r.point, distance: r.distance });
        tryReroute(p, fix);
      } else {
        setRejoin(null);
      }

      if (live.current.following) followCamera(p);

      if (p.arrived && !arrivedRef.current) {
        arrivedRef.current = true;
        setPaused(true);
        setTimeout(() => setArrivedOpen(true), 1200);
      }
    },
    [engine, followCamera, say, tryReroute],
  );

  // ---- GPS real ----
  useEffect(() => {
    if (simulate) return;
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    (async () => {
      const ok = await ensureLocationPermission();
      if (cancelled) return;
      if (!ok) {
        setGps('denied');
        return;
      }
      try {
        const s = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 1 },
          (loc) =>
            onFix({
              lon: loc.coords.longitude,
              lat: loc.coords.latitude,
              accuracy: loc.coords.accuracy,
              course: loc.coords.heading,
              speed: loc.coords.speed,
              timestamp: loc.timestamp,
            }),
          () => setGps('error'),
        );
        if (cancelled) s.remove();
        else sub = s;
      } catch {
        if (!cancelled) setGps('error');
      }
    })();
    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, [simulate, onFix]);

  // ---- Simulador ----
  useEffect(() => {
    if (!simulate || paused) return;
    const t = setInterval(() => {
      const simulator = engine.simulator;
      if (!simulator) return;
      simulator.speed = PROFILE_SIM_SPEED[route.profile] * simSpeed;
      onFix(simulator.step(1));
    }, 1000);
    return () => clearInterval(t);
  }, [engine, simulate, paused, simSpeed, route.profile, onFix]);

  // ---- Sair ----
  const exit = useCallback(() => {
    Alert.alert('Encerrar navegação?', undefined, [
      { text: 'Continuar', style: 'cancel' },
      { text: 'Encerrar', style: 'destructive', onPress: () => router.back() },
    ]);
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      exit();
      return true;
    });
    return () => sub.remove();
  }, [exit]);

  useEffect(() => () => stopSpeaking(), []);

  const toggleMute = () => {
    setMuted((m) => {
      if (!m) stopSpeaking();
      return !m;
    });
  };

  const recenter = () => {
    setFollowing(true);
    setOverview(false);
    const p = lastProgressRef.current;
    if (p) followCamera(p, 600);
  };

  const showOverview = () => {
    if (overview) {
      recenter();
      return;
    }
    setOverview(true);
    setFollowing(false);
    const b = activeRoute.bbox;
    cam((c) =>
      c.fitBounds(b, {
        padding: { top: insets.top + 150, bottom: live.current.panelH + 40, left: 40, right: 40 },
        bearing: 0,
        pitch: 0,
        duration: 900,
      }),
    );
  };

  const onRegionWillChange = (e: NativeSyntheticEvent<ViewStateChangeEvent>) => {
    if (e.nativeEvent.userInteraction && live.current.following) setFollowing(false);
  };

  const onRegionDidChange = (e: NativeSyntheticEvent<ViewStateChangeEvent>) => {
    const b = e.nativeEvent.bearing;
    setCamBearing((prev) => (Math.abs(angleDiff(prev, b)) >= 1 ? b : prev));
  };

  // ---- Orientação: o mapa gira com a rota ou fica com o norte para cima ----
  useEffect(() => {
    if (!orientHint) return;
    const t = setTimeout(() => setOrientHint(null), 2200);
    return () => clearTimeout(t);
  }, [orientHint]);

  const toggleOrientation = () => {
    const mode: NavOrientation = settings.navOrientation === 'next' ? 'route' : 'next';
    update({ navOrientation: mode }).catch(() => undefined);
    setOrientHint(mode === 'next' ? 'Próximo ponto para cima' : 'Mapa gira com a rota');
    setFollowing(true);
    setOverview(false);
    const p = lastProgressRef.current;
    if (p) followCamera(p, 700, mode);
    else {
      const c = activeRoute.coords[0];
      if (c) {
        cam((cr) =>
          cr.easeTo({
            center: c,
            bearing: initialBearing(activeRoute, mode),
            pitch: mode === 'next' ? 0 : 55,
            duration: 700,
          }),
        );
      }
    }
  };

  // ---- Dados derivados ----
  const lines = useMemo(() => [{ key: 'route', coords: activeRoute.coords }], [activeRoute]);
  const backwardColors = direction === 'backward';
  const initialView = useMemo<InitialViewState>(() => {
    const c = activeRoute.coords;
    const next = settings.navOrientation === 'next';
    return {
      center: c[0] ?? [0, 0],
      zoom: 16.5,
      pitch: next ? 0 : 55,
      bearing: initialBearing(activeRoute, settings.navOrientation),
      padding: next ? { top: winH * 0.4, bottom: 120, left: 0, right: 0 } : { top: winH * 0.42, bottom: 0, left: 0, right: 0 },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const maneuvers = activeRoute.maneuvers;
  const nextIdx = progress ? progress.nextIndex : maneuvers.length > 1 ? 1 : -1;
  const next = nextIdx >= 0 ? maneuvers[nextIdx] : maneuvers[maneuvers.length - 1];
  const distToNext = progress ? progress.distanceToNext : nextIdx >= 0 ? activeRoute.manAlong[nextIdx] : 0;
  const afterIdx = nextIdx >= 0 && nextIdx + 1 < maneuvers.length ? nextIdx + 1 : -1;
  const thenGap = afterIdx >= 0 ? activeRoute.manAlong[afterIdx] - activeRoute.manAlong[nextIdx] : Infinity;
  const showThen = afterIdx >= 0 && thenGap < (route.profile === 'pedestrian' ? 120 : 350);
  const current = progress ? maneuvers[progress.currentIndex] : maneuvers[0];
  const currentStreet = streetOf(current);
  const remainingTime = progress ? progress.remainingTime : activeRoute.duration;
  const remainingDistance = progress ? progress.remainingDistance : activeRoute.total;
  const eta = clock ? formatClock(new Date(clock + remainingTime * 1000)) : '--:--';

  const nextPoint = useMemo<GeoJSON.Feature | null>(() => {
    if (nextIdx < 0 || !maneuvers[nextIdx]) return null;
    const i = Math.min(Math.max(maneuvers[nextIdx].beginShapeIndex, 0), activeRoute.coords.length - 1);
    return { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: activeRoute.coords[i] } };
  }, [nextIdx, maneuvers, activeRoute]);

  const puck = useMemo<GeoJSON.Feature | null>(
    () =>
      progress
        ? {
            type: 'Feature',
            properties: { bearing: progress.displayBearing },
            geometry: { type: 'Point', coordinates: progress.displayPoint },
          }
        : null,
    [progress],
  );

  const rejoinLine = useMemo<GeoJSON.Feature | null>(
    () =>
      progress?.offRoute && rejoin
        ? {
            type: 'Feature',
            properties: {},
            geometry: { type: 'LineString', coordinates: [progress.userPoint, rejoin.point] },
          }
        : null,
    [progress, rejoin],
  );

  const offRoute = !!progress?.offRoute;
  const arrived = !!progress?.arrived;
  const n = route.waypoints.length;
  const destination = direction === 'forward' ? route.waypoints[n - 1] : route.waypoints[0];

  return (
    <View style={styles.flex}>
      {style ? (
        <Map
          style={StyleSheet.absoluteFill}
          mapStyle={style}
          logo={false}
          compass={false}
          attributionPosition={{ bottom: panelH + 8, left: 8 }}
          onRegionWillChange={onRegionWillChange}
          onRegionDidChange={onRegionDidChange}
        >
          <Camera ref={cameraRef} initialViewState={initialView} />
          <Images images={PUCK_IMAGES} />
          <RouteLines
            id="nav-route"
            lines={lines}
            width={10}
            color={backwardColors ? colors.routeBack : colors.route}
            casingColor={backwardColors ? colors.routeBackCasing : colors.routeCasing}
          />
          {nextPoint ? (
            <GeoJSONSource id="next-maneuver" data={nextPoint}>
              <Layer
                id="next-maneuver-dot"
                type="circle"
                paint={{
                  'circle-radius': 6,
                  'circle-color': '#FFFFFF',
                  'circle-stroke-color': backwardColors ? colors.routeBackCasing : colors.routeCasing,
                  'circle-stroke-width': 3,
                }}
              />
            </GeoJSONSource>
          ) : null}
          {rejoinLine ? (
            <GeoJSONSource id="rejoin" data={rejoinLine}>
              <Layer
                id="rejoin-line"
                type="line"
                beforeId="puck"
                layout={{ 'line-cap': 'round' }}
                paint={{ 'line-color': colors.warning, 'line-width': 4, 'line-dasharray': [0.5, 2] }}
              />
            </GeoJSONSource>
          ) : null}
          {route.waypoints.map((w, i) => (
            <PointMarker
              key={`${w.id}:${i}`}
              id={`nav-wp-${w.id}-${i}`}
              lon={w.lon}
              lat={w.lat}
              kind={kindOf(i, n)}
              label={dotOf(i, n)}
            />
          ))}
          {puck ? (
            <GeoJSONSource id="puck-source" data={puck}>
              <Layer id="puck" type="symbol" layout={PUCK_LAYOUT} />
            </GeoJSONSource>
          ) : null}
        </Map>
      ) : (
        <View style={[styles.center, { backgroundColor: '#E9EEF3' }]}>
          <ActivityIndicator color={colors.primary} />
        </View>
      )}

      {/* ---------- Instrução (topo) ---------- */}
      <View style={[styles.topWrap, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
        {gps === 'denied' || gps === 'error' ? (
          <View style={[styles.banner, { backgroundColor: colors.danger }]}>
            <MaterialIcons name="location-disabled" size={34} color="#FFFFFF" />
            <View style={styles.flex}>
              <Text style={styles.bannerTitle}>
                {gps === 'denied' ? 'Sem permissão de localização' : 'GPS indisponível'}
              </Text>
              <Text style={styles.bannerText}>
                {gps === 'denied'
                  ? 'Permita o acesso à localização para navegar.'
                  : 'Verifique se a localização do aparelho está ligada.'}
              </Text>
              {gps === 'denied' ? (
                <Pressable onPress={() => Linking.openSettings()} style={styles.bannerLink}>
                  <Text style={styles.bannerLinkText}>Abrir configurações</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : offRoute ? (
          <View style={[styles.banner, { backgroundColor: colors.warningDark }]}>
            <MaterialIcons name="wrong-location" size={38} color="#FFFFFF" />
            <View style={styles.flex}>
              <Text style={styles.bannerTitle}>Você saiu da rota</Text>
              <Text style={styles.bannerText}>
                {rerouting
                  ? 'Recalculando o caminho…'
                  : rejoin
                    ? `Volte para a rota pela linha tracejada (${formatDistance(rejoin.distance)}).`
                    : 'Volte para a rota.'}
              </Text>
              {!online && settings.autoReroute ? (
                <Text style={styles.bannerSmall}>Sem internet para recalcular: siga até a linha da rota.</Text>
              ) : null}
            </View>
            {rerouting ? <ActivityIndicator color="#FFFFFF" /> : null}
          </View>
        ) : !progress ? (
          <View style={[styles.banner, { backgroundColor: colors.navDark }]}>
            <ActivityIndicator color="#FFFFFF" />
            <View style={styles.flex}>
              <Text style={styles.bannerTitle}>Procurando sinal de GPS…</Text>
              <Text style={styles.bannerText} numberOfLines={2}>
                {maneuvers[0]?.instruction ?? ''}
              </Text>
            </View>
          </View>
        ) : (
          <View>
            <View style={[styles.banner, { backgroundColor: colors.nav }, showThen && styles.bannerJoined]}>
              <View style={styles.maneuverIcon}>
                <ManeuverIcon type={arrived ? 4 : next?.type ?? 8} size={44} color="#FFFFFF" />
              </View>
              <View style={styles.flex}>
                <Text style={styles.distance}>
                  {arrived || (next && isDestinationType(next.type) && distToNext < 30)
                    ? 'Chegando'
                    : formatDistance(distToNext)}
                </Text>
                <Text style={styles.instruction} numberOfLines={3}>
                  {arrived
                    ? 'Você chegou ao destino'
                    : next && isDestinationType(next.type)
                      ? `Destino: ${destination?.name ?? 'à frente'}`
                      : (next?.instruction ?? '')}
                </Text>
              </View>
            </View>
            {showThen && !arrived ? (
              <View style={styles.then}>
                <Text style={styles.thenText}>Depois</Text>
                <ManeuverIcon type={maneuvers[afterIdx].type} size={22} color="#FFFFFF" />
              </View>
            ) : null}
          </View>
        )}
        {simulate ? (
          <View style={styles.simTag}>
            <MaterialIcons name="smart-display" size={14} color={colors.primaryDark} />
            <Text style={styles.simTagText}>Simulação</Text>
          </View>
        ) : null}
      </View>

      {/* ---------- Bússola e tipo de mapa ---------- */}
      <View style={[styles.mapControls, { bottom: panelH + 70 }]} pointerEvents="box-none">
        <View style={styles.controlRow} pointerEvents="box-none">
          {orientHint ? (
            <View style={styles.hint}>
              <Text style={styles.hintText}>{orientHint}</Text>
            </View>
          ) : null}
          <Pressable
            onPress={toggleOrientation}
            accessibilityRole="button"
            accessibilityLabel={
              settings.navOrientation === 'next'
                ? 'Próximo ponto para cima. Toque para o mapa girar com a rota'
                : 'O mapa gira com a rota. Toque para deixar o próximo ponto sempre para cima'
            }
            hitSlop={6}
            style={({ pressed }) => [
              styles.compass,
              settings.navOrientation === 'next' && styles.compassLocked,
              pressed && { opacity: 0.75 },
            ]}
          >
            <View style={[styles.needle, { transform: [{ rotate: `${-camBearing}deg` }] }]}>
              <View style={styles.needleNorth} />
              <View style={styles.needleSouth} />
            </View>
          </Pressable>
        </View>
        <MapTypeButton compact satelliteOffline={satelliteOffline} />
      </View>

      {/* ---------- Botões laterais ---------- */}
      <View style={[styles.sideButtons, { bottom: panelH + 16 }]} pointerEvents="box-none">
        {progress && !following ? (
          <Pressable onPress={recenter} style={styles.recenter} accessibilityRole="button">
            <MaterialIcons name="navigation" size={20} color={colors.primary} />
            <Text style={styles.recenterText}>Centralizar</Text>
          </Pressable>
        ) : (
          <View />
        )}
        {currentStreet && progress && !offRoute ? (
          <View style={styles.streetPill}>
            <Text style={styles.streetText} numberOfLines={1}>
              {currentStreet}
            </Text>
          </View>
        ) : null}
      </View>

      {/* ---------- Painel inferior ---------- */}
      <View
        style={[styles.panel, { paddingBottom: insets.bottom + 12 }]}
        onLayout={(e) => setPanelH(e.nativeEvent.layout.height)}
      >
        {simulate ? (
          <View style={styles.simRow}>
            <IconButton
              icon={paused ? 'play-arrow' : 'pause'}
              label={paused ? 'Continuar simulação' : 'Pausar simulação'}
              bg={colors.primarySoft}
              color={colors.primaryDark}
              size={38}
              iconSize={22}
              onPress={() => setPaused((v) => !v)}
              disabled={arrived}
            />
            {SIM_SPEEDS.map((s) => (
              <Pressable
                key={s}
                onPress={() => setSimSpeed(s)}
                style={[styles.speedChip, simSpeed === s && styles.speedChipOn]}
                accessibilityRole="button"
                accessibilityLabel={`Velocidade ${s} vezes`}
              >
                <Text style={[styles.speedText, simSpeed === s && styles.speedTextOn]}>{s}x</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <View style={styles.panelRow}>
          <IconButton icon="close" label="Encerrar navegação" bg={colors.dangerSoft} color={colors.danger} onPress={exit} />
          <View style={styles.eta}>
            <Text style={styles.etaTime}>{formatDuration(remainingTime)}</Text>
            <Text style={styles.etaMeta} numberOfLines={1}>
              {formatDistance(remainingDistance)} · chegada {eta}
            </Text>
          </View>
          <IconButton
            icon={muted ? 'volume-off' : 'volume-up'}
            label={muted ? 'Ativar voz' : 'Silenciar voz'}
            bg={colors.bg}
            onPress={toggleMute}
          />
          <IconButton
            icon={overview ? 'navigation' : 'zoom-out-map'}
            label={overview ? 'Voltar a seguir' : 'Ver rota inteira'}
            bg={colors.bg}
            onPress={showOverview}
          />
        </View>
      </View>

      <Dialog
        visible={arrivedOpen}
        title="Você chegou!"
        onClose={() => setArrivedOpen(false)}
        actions={
          <>
            {direction === 'forward' ? (
              <Button
                small
                variant="outline"
                icon="u-turn-left"
                title="Navegar a volta"
                onPress={() => {
                  setArrivedOpen(false);
                  router.replace(`/navigate/${route.id}?dir=backward${simulate ? '&sim=1' : ''}`);
                }}
              />
            ) : null}
            <Button small title="Encerrar" onPress={() => router.back()} />
          </>
        }
      >
        <View style={styles.arrived}>
          <MaterialIcons name="flag" size={28} color={colors.nav} />
          <Text style={styles.arrivedText}>{destination?.name ?? 'Destino'}</Text>
        </View>
      </Dialog>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  topWrap: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 10, gap: 8 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: radius.lg,
    ...shadow(6),
  },
  bannerJoined: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  maneuverIcon: { width: 52, alignItems: 'center' },
  distance: { color: '#FFFFFF', fontSize: 28, fontWeight: '800' },
  instruction: { color: '#FFFFFF', fontSize: 18, fontWeight: '600', lineHeight: 23, marginTop: 2 },
  bannerTitle: { color: '#FFFFFF', fontSize: 19, fontWeight: '800' },
  bannerText: { color: '#FFFFFF', fontSize: 15, lineHeight: 20, marginTop: 2 },
  bannerSmall: { color: '#FFFFFF', fontSize: 13, marginTop: 4, opacity: 0.9 },
  bannerLink: { marginTop: 8, alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: radius.sm, paddingHorizontal: 10, paddingVertical: 6 },
  bannerLinkText: { color: '#FFFFFF', fontWeight: '700' },
  then: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    backgroundColor: colors.navDark,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomLeftRadius: radius.md,
    borderBottomRightRadius: radius.md,
  },
  thenText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  simTag: {
    alignSelf: 'flex-end',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primarySoft,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  simTagText: { color: colors.primaryDark, fontSize: 12, fontWeight: '700' },
  mapControls: { position: 'absolute', right: 12, alignItems: 'flex-end', gap: 10 },
  controlRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hint: {
    backgroundColor: 'rgba(32, 33, 36, 0.88)',
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  hintText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  compass: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderWidth: 2,
    borderColor: 'transparent',
    ...shadow(4),
  },
  compassLocked: { borderColor: colors.primary },
  needle: { alignItems: 'center' },
  needleNorth: {
    width: 0,
    height: 0,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderBottomWidth: 13,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: colors.danger,
  },
  needleSouth: {
    width: 0,
    height: 0,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderTopWidth: 13,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: '#9AA0A6',
  },
  sideButtons: {
    position: 'absolute',
    left: 12,
    right: 12,
    alignItems: 'center',
    gap: 10,
  },
  recenter: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.card,
    borderRadius: radius.pill,
    paddingHorizontal: 16,
    height: 44,
    ...shadow(4),
  },
  recenterText: { color: colors.primary, fontWeight: '700', fontSize: 15 },
  streetPill: {
    maxWidth: '80%',
    backgroundColor: colors.card,
    borderRadius: radius.pill,
    paddingHorizontal: 14,
    paddingVertical: 6,
    ...shadow(3),
  },
  streetText: { fontSize: 14, fontWeight: '600', color: colors.text },
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: 16,
    paddingTop: 14,
    gap: 12,
    ...shadow(12),
  },
  panelRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  eta: { flex: 1, alignItems: 'center' },
  etaTime: { fontSize: 24, fontWeight: '800', color: colors.nav },
  etaMeta: { fontSize: 14, color: colors.textSecondary, marginTop: 1 },
  simRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  speedChip: {
    minWidth: 48,
    height: 36,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  speedChipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  speedText: { fontWeight: '700', color: colors.textSecondary },
  speedTextOn: { color: '#FFFFFF' },
  arrived: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  arrivedText: { flex: 1, fontSize: 16, color: colors.text },
});
