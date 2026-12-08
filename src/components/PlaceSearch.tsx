import { MaterialIcons } from '@expo/vector-icons';
import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  coordLabel,
  isShortMapLink,
  matchesQuery,
  parseCoordinates,
  PLACE_FILTERS,
  type LatLon,
  type PlaceFilter,
  type PlaceKind,
} from '../lib/places';
import { resolveMapLink, searchPlaces, type Place } from '../services/geocoding';
import { colors, radius } from '../theme';
import { KIND_ICONS, placeIcon } from './placeIcons';
import { ListRow } from './ui';

export interface PickedPlace {
  lat: number;
  lon: number;
  name: string;
  kind?: PlaceKind;
  /** Área do lugar [oeste, sul, leste, norte] (cidades, bairros, ruas...). */
  bbox?: [number, number, number, number];
}

/** Lugar já usado em alguma rota salva (aparece na busca mesmo sem internet). */
export interface SavedPlace {
  key: string;
  lat: number;
  lon: number;
  name: string;
}

interface Props {
  visible: boolean;
  title: string;
  /** 'point' = escolher um ponto da rota; 'explore' = pesquisar e mover o mapa. */
  mode?: 'point' | 'explore';
  photonUrl: string;
  online: boolean;
  /** Prefere resultados perto daqui (centro do mapa ou localização). */
  near?: { lat: number; lon: number } | null;
  /** Zoom do mapa (define o quanto a busca prefere o que está perto). */
  zoom?: number;
  saved?: SavedPlace[];
  onClose: () => void;
  onPick: (p: PickedPlace) => void;
  onPickOnMap?: () => void;
  onUseMyLocation: () => void;
}

/** Tela de busca: ruas, números, CEPs, bairros, cidades, estados, países, lugares e coordenadas. */
export function PlaceSearch(props: Props) {
  const inputRef = useRef<TextInputInstance>(null);
  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      onRequestClose={props.onClose}
      onShow={() => {
        setTimeout(() => inputRef.current?.focus(), 150);
      }}
      statusBarTranslucent
    >
      {/* O conteúdo só existe com a tela aberta: cada abertura começa com a busca limpa. */}
      {props.visible ? <SearchBody {...props} inputRef={inputRef} /> : null}
    </Modal>
  );
}

interface SearchResult {
  key: string;
  places: Place[];
  error: string | null;
}

interface LinkResult {
  key: string;
  coords: LatLon | null;
}

const MAX_SAVED = 5;

function SearchBody({
  title,
  mode = 'point',
  photonUrl,
  online,
  near,
  zoom,
  saved,
  onClose,
  onPick,
  onPickOnMap,
  onUseMyLocation,
  inputRef,
}: Props & { inputRef: RefObject<TextInputInstance | null> }) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PlaceFilter>('all');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [link, setLink] = useState<LinkResult | null>(null);

  const q = query.trim();
  const coords = parseCoordinates(q);
  const shortLink = !coords && isShortMapLink(q);
  const isUrl = /^(https?:|geo:|www\.)/i.test(q);
  const searchable = online && q.length >= 3 && !coords && !isUrl;
  const nearKey = near ? `${near.lat.toFixed(3)},${near.lon.toFixed(3)},${Math.round(zoom ?? 0)}` : '';
  const key = `${q}|${nearKey}|${filter}`;

  useEffect(() => {
    if (!searchable) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchPlaces(photonUrl, q, { near, zoom, filter, signal: controller.signal })
        .then((places) => setResult({ key, places, error: null }))
        .catch((e) => {
          if (!controller.signal.aborted) {
            setResult({ key, places: [], error: (e as Error)?.message ?? 'Erro na busca.' });
          }
        });
    }, 450);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `near` e `zoom` entram pela chave (nearKey), para não refazer a busca a cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, searchable, photonUrl]);

  // Link curto (ex.: maps.app.goo.gl, do WhatsApp): abre o link para achar as coordenadas.
  useEffect(() => {
    if (!shortLink || !online) return;
    const controller = new AbortController();
    resolveMapLink(q, controller.signal).then((c) => {
      if (!controller.signal.aborted) setLink({ key: q, coords: c });
    });
    return () => controller.abort();
  }, [q, shortLink, online]);

  const current = searchable && result?.key === key ? result : null;
  const loading = searchable && !current;
  const results = current?.places ?? [];
  const error = current?.error ?? null;
  const linkCoords = shortLink && link?.key === q ? link.coords : undefined;
  const savedMatches =
    filter === 'all' && q.length >= 2 && saved ? saved.filter((s) => matchesQuery(s.name, q)).slice(0, MAX_SAVED) : [];

  const pick = (p: PickedPlace) => {
    Keyboard.dismiss();
    onPick(p);
  };
  const pickCoords = (c: LatLon) => pick({ lat: c.lat, lon: c.lon, name: coordLabel(c.lat, c.lon), kind: 'coords' });

  const explore = mode === 'explore';
  const placeholder = explore ? 'Rua, número, CEP, bairro, cidade, lugar…' : `Buscar ${title.toLowerCase()}…`;

  let linkInfo: string | null = null;
  if (shortLink && !linkCoords) {
    if (!online) linkInfo = 'Sem internet não dá para abrir o link. Cole as coordenadas (ex.: -23.5505, -46.6333).';
    else if (linkCoords === null) linkInfo = 'Não foi possível achar a localização neste link.';
    else linkInfo = 'Abrindo o link de localização…';
  } else if (isUrl && !coords && !shortLink) {
    linkInfo = 'Este link não tem coordenadas. Use um link de localização (Google Maps, WhatsApp, OpenStreetMap).';
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.searchBar}>
        <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Voltar">
          <MaterialIcons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
        <TextInput
          ref={inputRef}
          value={query}
          onChangeText={setQuery}
          placeholder={placeholder}
          placeholderTextColor={colors.textMuted}
          selectionColor={colors.primary}
          style={styles.input}
          returnKeyType="search"
          autoCorrect={false}
          accessibilityLabel={explore ? 'Pesquisar no mapa' : `Buscar endereço para ${title}`}
        />
        {query ? (
          <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityLabel="Limpar busca">
            <MaterialIcons name="close" size={22} color={colors.textSecondary} />
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.filters}
        style={styles.filtersBar}
      >
        {PLACE_FILTERS.map((f) => {
          const on = f.id === filter;
          return (
            <Pressable
              key={f.id}
              onPress={() => setFilter(f.id)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`Filtro: ${f.label}`}
              style={[styles.filter, on && styles.filterOn]}
            >
              <Text style={[styles.filterText, on && styles.filterTextOn]}>{f.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <FlatList
        data={results}
        keyExtractor={(p) => p.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={
          <View>
            <Text style={styles.title}>{title}</Text>
            <ListRow
              icon="my-location"
              title={explore ? 'Ir para minha localização' : 'Usar minha localização'}
              onPress={onUseMyLocation}
            />
            {!explore && onPickOnMap ? (
              <ListRow
                icon="touch-app"
                title="Escolher no mapa"
                subtitle="Toque no ponto desejado no mapa"
                onPress={onPickOnMap}
              />
            ) : null}
            {coords ? (
              <ListRow
                icon={KIND_ICONS.coords}
                title={explore ? 'Ir para estas coordenadas' : 'Usar estas coordenadas'}
                subtitle={coordLabel(coords.lat, coords.lon)}
                onPress={() => pickCoords(coords)}
              />
            ) : null}
            {linkCoords ? (
              <ListRow
                icon="link"
                title={explore ? 'Ir para o local do link' : 'Usar o local do link'}
                subtitle={coordLabel(linkCoords.lat, linkCoords.lon)}
                onPress={() => pickCoords(linkCoords)}
              />
            ) : null}
            {linkInfo ? <Text style={styles.info}>{linkInfo}</Text> : null}

            {savedMatches.length > 0 ? (
              <>
                <Text style={styles.group}>Nas suas rotas</Text>
                {savedMatches.map((s) => (
                  <ListRow
                    key={s.key}
                    icon={KIND_ICONS.saved}
                    title={s.name}
                    subtitle={coordLabel(s.lat, s.lon)}
                    onPress={() => pick({ lat: s.lat, lon: s.lon, name: s.name, kind: 'saved' })}
                  />
                ))}
              </>
            ) : null}

            <View style={styles.divider} />
            {!online ? (
              <Text style={styles.info}>
                Sem internet a busca de endereços não funciona. Use os lugares das suas rotas,
                {explore ? '' : ' “Escolher no mapa”,'} coordenadas (ex.: -23.5505, -46.6333) ou um link de
                localização que tenha coordenadas.
              </Text>
            ) : q.length === 0 ? (
              <Text style={styles.info}>
                Busque por rua, número, CEP, bairro, cidade, estado, país ou lugares como farmácia, posto, hospital,
                praia e parque. Também aceita coordenadas e links de localização (Google Maps, WhatsApp,
                OpenStreetMap).
              </Text>
            ) : q.length < 3 && !coords ? (
              <Text style={styles.info}>Digite pelo menos 3 letras.</Text>
            ) : null}
            {loading ? <ActivityIndicator color={colors.primary} style={{ marginVertical: 16 }} /> : null}
            {error ? <Text style={[styles.info, { color: colors.danger }]}>{error}</Text> : null}
            {!loading && !error && searchable && results.length === 0 ? (
              <Text style={styles.info}>Nenhum lugar encontrado{filter !== 'all' ? ' com este filtro' : ''}.</Text>
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <ListRow
            icon={placeIcon(item.kind, item.osmKey, item.osmValue)}
            title={item.name}
            subtitle={[item.category, item.subtitle].filter(Boolean).join(' · ')}
            onPress={() => pick({ lat: item.lat, lon: item.lon, name: item.name, kind: item.kind, bbox: item.bbox })}
          />
        )}
      />
      <Text style={styles.credit}>Busca: Photon · dados © colaboradores do OpenStreetMap</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.card },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    height: 60,
  },
  input: { flex: 1, fontSize: 17, color: colors.text, height: 48 },
  filtersBar: {
    flexGrow: 0,
    flexShrink: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  filters: { gap: 8, paddingHorizontal: 16, paddingBottom: 10 },
  filter: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  filterOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
  filterTextOn: { color: '#FFFFFF' },
  title: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 4,
  },
  group: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 2,
  },
  divider: { height: 8, backgroundColor: colors.bg, marginVertical: 4 },
  info: { paddingHorizontal: 16, paddingVertical: 12, color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  credit: { textAlign: 'center', fontSize: 11, color: colors.textMuted, paddingVertical: 6 },
});
