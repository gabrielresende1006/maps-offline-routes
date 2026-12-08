import { MaterialIcons } from '@expo/vector-icons';
import { router, Stack } from 'expo-router';
import { useCallback } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { askExport, runImport } from '@/components/exportActions';
import { RouteCard } from '@/components/RouteCard';
import { Banner, Button, ConnectivityBadge, EmptyState, IconButton } from '@/components/ui';
import { useOnline } from '@/hooks/useOnline';
import { useRoutes } from '@/hooks/useRoutes';
import { offlineMaps } from '@/services/offlineMaps';
import { deleteRoute } from '@/services/routesRepo';
import { colors, radius, shadow } from '@/theme';
import type { Direction, SavedRoute } from '@/types';

export default function HomeScreen() {
  const { routes, loading, error } = useRoutes();
  const { online } = useOnline();
  const insets = useSafeAreaInsets();

  const openRoute = useCallback((r: SavedRoute) => router.push(`/route/${r.id}`), []);

  const navigate = useCallback(
    (r: SavedRoute, dir: Direction) => {
      const go = () => router.push(`/navigate/${r.id}?dir=${dir}`);
      if (!online && !r.offline?.complete) {
        Alert.alert(
          r.offline ? 'Mapa offline incompleto' : 'Sem mapa offline',
          'Você está sem internet, então o mapa pode aparecer em branco em alguns trechos. A linha da rota, as instruções e a voz funcionam normalmente.',
          [
            { text: 'Cancelar', style: 'cancel' },
            { text: 'Navegar mesmo assim', onPress: go },
          ],
        );
      } else {
        go();
      }
    },
    [online],
  );

  const onLongPress = useCallback((r: SavedRoute) => {
    Alert.alert(r.name, undefined, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Exportar', onPress: () => askExport([r]) },
      {
        text: 'Excluir',
        style: 'destructive',
        onPress: () =>
          Alert.alert('Excluir rota?', `"${r.name}" e o mapa offline dela serão apagados deste aparelho.`, [
            { text: 'Cancelar', style: 'cancel' },
            {
              text: 'Excluir',
              style: 'destructive',
              onPress: async () => {
                await offlineMaps.remove(r.id, { keepInfo: true }).catch(() => undefined);
                await deleteRoute(r.id);
              },
            },
          ]),
      },
    ]);
  }, []);

  const newRoute = () => {
    if (!online) {
      Alert.alert(
        'Sem internet',
        'Para buscar rotas é preciso estar online (a busca usa o Valhalla/OpenStreetMap). As rotas já salvas funcionam offline.',
      );
      return;
    }
    router.push('/planner');
  };

  const header = (
    <View style={styles.listHeader}>
      <View style={styles.statusRow}>
        <ConnectivityBadge online={online} />
        <Text style={styles.statusText}>
          {online ? 'Crie rotas e baixe os mapas' : 'Navegue pelas rotas com mapa baixado'}
        </Text>
      </View>
      {error ? <Banner icon="error-outline" tone="danger" text={error} /> : null}
      {routes.length > 0 ? (
        <View style={styles.tools}>
          <Button small variant="outline" icon="file-upload" title="Importar" onPress={() => runImport(online)} />
          <Button small variant="outline" icon="share" title="Exportar todas" onPress={() => askExport(routes)} />
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={styles.flex}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <IconButton
              icon="settings"
              label="Configurações"
              bg="transparent"
              size={40}
              onPress={() => router.push('/settings')}
            />
          ),
        }}
      />
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      ) : (
        <FlatList
          data={routes}
          keyExtractor={(r) => r.id}
          renderItem={({ item }) => (
            <RouteCard route={item} onOpen={openRoute} onNavigate={navigate} onLongPress={onLongPress} />
          )}
          ListHeaderComponent={header}
          ListEmptyComponent={
            <EmptyState
              icon="alt-route"
              title="Nenhuma rota salva"
              text="Crie uma rota no mapa (saída, paradas e chegada), salve e baixe o mapa para navegar mesmo sem internet. Também dá para importar rotas de um arquivo .json."
            >
              <Button icon="add-location-alt" title="Criar rota" onPress={newRoute} disabled={!online} />
              <Button variant="outline" icon="file-upload" title="Importar arquivo .json" onPress={() => runImport(online)} />
              {!online ? <Text style={styles.hint}>Conecte-se à internet para criar rotas.</Text> : null}
            </EmptyState>
          }
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 110 }]}
          ItemSeparatorComponent={Separator}
        />
      )}

      {routes.length > 0 ? (
        <Pressable
          onPress={newRoute}
          accessibilityRole="button"
          accessibilityLabel="Nova rota"
          style={({ pressed }) => [
            styles.fab,
            { bottom: insets.bottom + 20 },
            !online && styles.fabOff,
            pressed && { opacity: 0.9 },
          ]}
        >
          <MaterialIcons name="add-location-alt" size={24} color="#FFFFFF" />
          <Text style={styles.fabText}>Nova rota</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Separator() {
  return <View style={{ height: 12 }} />;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { padding: 16, flexGrow: 1 },
  listHeader: { gap: 12, marginBottom: 14 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  statusText: { flex: 1, fontSize: 14, color: colors.textSecondary },
  tools: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  hint: { textAlign: 'center', color: colors.textSecondary, fontSize: 13 },
  fab: {
    position: 'absolute',
    right: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.primary,
    paddingHorizontal: 20,
    height: 56,
    borderRadius: radius.lg,
    ...shadow(6),
  },
  fabOff: { backgroundColor: colors.textMuted },
  fabText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});
