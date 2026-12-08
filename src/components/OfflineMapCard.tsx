import { MaterialIcons } from '@expo/vector-icons';
import { useMemo } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { useDownloadProgress } from '../hooks/useDownloadProgress';
import { formatBytes, formatDate } from '../lib/format';
import { decodePolyline } from '../lib/polyline';
import { planRouteTiles } from '../lib/tiles';
import { MAX_TILES_PER_SESSION, offlineMaps } from '../services/offlineMaps';
import { useSettings } from '../services/settings';
import { colors } from '../theme';
import type { SavedRoute } from '../types';
import { offlineSummary } from './RouteCard';
import { Button, Card, ProgressBar } from './ui';

const nf = (n: number) => n.toLocaleString('pt-BR');

/** Status e ações do mapa offline de uma rota (baixar, continuar, pausar, atualizar, remover). */
export function OfflineMapCard({ route, online }: { route: SavedRoute; online: boolean }) {
  const { settings } = useSettings();
  const { progress, active } = useDownloadProgress(route.id);
  const info = route.offline;
  const summary = offlineSummary(route, progress, active);

  // Estimativa de quantas partes (tiles) o mapa terá, para avisar antes de baixar.
  const estimate = useMemo(() => {
    if (info) return null;
    try {
      return planRouteTiles([decodePolyline(route.forward.polyline), decodePolyline(route.backward.polyline)], {
        bufferMeters: settings.corridorMeters,
        maxZoom: 14,
        corridorMinZoom: 11,
        overviewBufferMeters: 5000,
      }).length;
    } catch {
      return null;
    }
  }, [info, route.forward.polyline, route.backward.polyline, settings.corridorMeters]);

  const start = (refresh = false) => {
    offlineMaps
      .start(route.id, { styleId: settings.mapStyle, corridorMeters: settings.corridorMeters, refresh })
      .catch((e) => Alert.alert('Mapa offline', (e as Error)?.message ?? 'Erro ao baixar o mapa.'));
  };

  const confirmRemove = () =>
    Alert.alert('Remover mapa offline?', 'A rota continua salva, mas sem o mapa para usar sem internet.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Remover',
        style: 'destructive',
        onPress: () => {
          offlineMaps.remove(route.id).catch(() => Alert.alert('Mapa offline', 'Não foi possível remover o mapa.'));
        },
      },
    ]);

  const confirmRefresh = () =>
    Alert.alert(
      'Atualizar mapa offline?',
      'Apaga o mapa baixado e baixa a versão mais recente (ruas novas, nomes atualizados).',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Atualizar', onPress: () => start(true) },
      ],
    );

  let detail: string;
  if (active) {
    const p = progress;
    detail =
      p && p.total > 0
        ? `${nf(p.done)} de ${nf(p.total)} partes · ${formatBytes(p.bytes)}`
        : 'Preparando o download…';
  } else if (info?.complete) {
    detail = `${nf(info.totalTiles)} partes · ${formatBytes(info.bytes)} · atualizado em ${formatDate(info.updatedAt)}`;
  } else if (info) {
    detail = `${nf(info.downloadedTiles)} de ${nf(info.totalTiles)} partes · ${formatBytes(info.bytes)}`;
  } else {
    const parts = estimate ? Math.ceil(estimate / MAX_TILES_PER_SESSION) : 1;
    detail =
      'Baixe o mapa em volta da rota para navegar sem internet.' +
      (estimate ? ` Cerca de ${nf(estimate)} partes${parts > 1 ? `, baixadas em ${parts} etapas` : ''}.` : '');
  }

  const message = !active && progress?.message && progress.status !== 'done' ? progress.message : null;

  return (
    <Card style={styles.card}>
      <View style={styles.header}>
        <MaterialIcons name={summary.icon} size={22} color={summary.color} />
        <Text style={[styles.title, { color: summary.color }]}>{summary.text}</Text>
      </View>
      <Text style={styles.detail}>{detail}</Text>
      {active || (info && !info.complete) ? (
        <ProgressBar value={summary.pct ?? 0} color={active ? colors.primary : colors.warning} />
      ) : null}
      {message ? <Text style={styles.message}>{message}</Text> : null}
      {!online && !info?.complete && !active ? (
        <Text style={styles.message}>Conecte-se à internet para baixar o mapa.</Text>
      ) : null}

      <View style={styles.actions}>
        {active ? (
          <Button small variant="outline" icon="pause" title="Pausar" onPress={() => offlineMaps.cancel(route.id)} />
        ) : !info ? (
          <Button small icon="download" title="Baixar mapa" disabled={!online} onPress={() => start(false)} />
        ) : !info.complete ? (
          <Button small icon="play-arrow" title="Continuar" disabled={!online} onPress={() => start(false)} />
        ) : (
          <Button small variant="outline" icon="refresh" title="Atualizar" disabled={!online} onPress={confirmRefresh} />
        )}
        {info && !active ? (
          <Button small variant="danger" icon="delete-outline" title="Remover" onPress={confirmRemove} />
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 16, fontWeight: '700', flex: 1 },
  detail: { fontSize: 14, color: colors.textSecondary, lineHeight: 20 },
  message: { fontSize: 13, color: colors.warningDark, lineHeight: 18 },
  actions: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
});
