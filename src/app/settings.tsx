import { MaterialIcons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Banner, Button, Card, ListRow, SectionTitle, Segmented, TextField, ToggleRow } from '@/components/ui';
import { useRoutes } from '@/hooks/useRoutes';
import { formatBytes } from '@/lib/format';
import { MAP_STYLES, MAP_TYPES } from '@/services/mapStyle';
import { offlineMaps } from '@/services/offlineMaps';
import { pingValhalla } from '@/services/routing';
import { DEFAULT_SETTINGS, useSettings } from '@/services/settings';
import { hasPortugueseVoice, speak } from '@/services/speech';
import { colors } from '@/theme';

const isUrl = (s: string) => /^https?:\/\/[^\s/]+/i.test(s.trim());

const RATE_OPTIONS = [
  { value: '0.85', label: 'Devagar' },
  { value: '1', label: 'Normal' },
  { value: '1.15', label: 'Rápida' },
];
const OFF_ROUTE_OPTIONS = [
  { value: '30', label: '30 m' },
  { value: '40', label: '40 m' },
  { value: '60', label: '60 m' },
];
const CORRIDOR_OPTIONS = [
  { value: '500', label: '500 m' },
  { value: '1000', label: '1 km' },
  { value: '2000', label: '2 km' },
];

export default function SettingsScreen() {
  const { settings, update } = useSettings();
  const { routes } = useRoutes();
  const insets = useSafeAreaInsets();
  // Rascunho enquanto o usuário digita; sem rascunho, mostra o valor salvo.
  const [valhallaDraft, setValhallaDraft] = useState<string | null>(null);
  const [photonDraft, setPhotonDraft] = useState<string | null>(null);
  const valhalla = valhallaDraft ?? settings.valhallaUrl;
  const photon = photonDraft ?? settings.photonUrl;
  const [testing, setTesting] = useState(false);
  const [ptVoice, setPtVoice] = useState(true);

  useEffect(() => {
    hasPortugueseVoice().then(setPtVoice);
  }, []);

  const commitUrl = (key: 'valhallaUrl' | 'photonUrl', value: string) => {
    const v = value.trim();
    const clearDraft = key === 'valhallaUrl' ? setValhallaDraft : setPhotonDraft;
    if (!isUrl(v)) {
      Alert.alert('Endereço inválido', 'Use um endereço começando com http:// ou https://');
      clearDraft(null);
      return;
    }
    if (v !== settings[key]) update({ [key]: v });
    clearDraft(null);
  };

  const testValhalla = async () => {
    const url = valhalla.trim();
    if (!isUrl(url)) {
      Alert.alert('Endereço inválido', 'Use um endereço começando com http:// ou https://');
      return;
    }
    setTesting(true);
    const ok = await pingValhalla(url);
    setTesting(false);
    Alert.alert('Servidor de rotas', ok ? 'O servidor respondeu. Tudo certo!' : 'Não foi possível falar com o servidor.');
  };

  const withMaps = routes.filter((r) => r.offline);
  const used = offlineMaps.storageUsed(routes);

  const removeAllMaps = () =>
    Alert.alert(
      'Apagar todos os mapas offline?',
      'As rotas continuam salvas, mas será preciso baixar os mapas de novo para usar sem internet.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Apagar',
          style: 'destructive',
          onPress: () => {
            offlineMaps
              .removeAll(routes)
              .catch(() => Alert.alert('Mapas offline', 'Não foi possível apagar todos os arquivos.'));
          },
        },
      ],
    );

  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}>
      <SectionTitle>Servidores (gratuitos)</SectionTitle>
      <Card style={styles.gap}>
        <TextField
          label="Valhalla — cálculo de rotas"
          value={valhalla}
          onChangeText={setValhallaDraft}
          onEndEditing={() => commitUrl('valhallaUrl', valhalla)}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <TextField
          label="Photon — busca de endereços"
          value={photon}
          onChangeText={setPhotonDraft}
          onEndEditing={() => commitUrl('photonUrl', photon)}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <View style={styles.row}>
          <Button small variant="outline" icon="network-check" title="Testar Valhalla" onPress={testValhalla} loading={testing} />
          <Button
            small
            variant="ghost"
            title="Restaurar padrão"
            onPress={() => {
              setValhallaDraft(null);
              setPhotonDraft(null);
              update({ valhallaUrl: DEFAULT_SETTINGS.valhallaUrl, photonUrl: DEFAULT_SETTINGS.photonUrl });
            }}
          />
        </View>
        <Text style={styles.note}>
          Os servidores públicos são compartilhados e têm limite de uso. Você pode usar o seu próprio servidor
          Valhalla (veja o README).
        </Text>
      </Card>

      <SectionTitle>Tipo de mapa</SectionTitle>
      <Card style={styles.list}>
        <View style={[styles.inner, { paddingTop: 14 }]}>
          <Segmented
            options={MAP_TYPES.map((t) => ({
              value: t.id,
              label: t.label,
              icon: t.id === 'hybrid' ? ('satellite-variant' as const) : ('map-outline' as const),
            }))}
            value={settings.mapType}
            onChange={(v) => update({ mapType: v })}
          />
          <Text style={styles.note}>{MAP_TYPES.find((t) => t.id === settings.mapType)?.description}</Text>
        </View>
      </Card>
      <Text style={styles.noteOut}>
        Também dá para trocar pelo botão “Satélite / Mapa” nas telas de mapa. Sem internet, o híbrido volta ao mapa
        padrão (as fotos de satélite não ficam salvas no aparelho).
      </Text>

      <SectionTitle>Estilo do mapa</SectionTitle>
      <Card style={styles.list}>
        {MAP_STYLES.map((m) => (
          <ListRow
            key={m.id}
            icon="map"
            title={m.label}
            onPress={() => update({ mapStyle: m.id })}
            right={
              <MaterialIcons
                name={settings.mapStyle === m.id ? 'radio-button-checked' : 'radio-button-unchecked'}
                size={22}
                color={settings.mapStyle === m.id ? colors.primary : colors.textMuted}
              />
            }
          />
        ))}
      </Card>
      <Text style={styles.noteOut}>Mapas offline já baixados mantêm o estilo do download (use “Atualizar” na rota).</Text>

      <SectionTitle>Voz</SectionTitle>
      <Card style={styles.list}>
        <ToggleRow
          icon="record-voice-over"
          title="Instruções por voz"
          subtitle="Usa a voz do próprio aparelho (funciona offline)"
          value={settings.voiceEnabled}
          onValueChange={(v) => update({ voiceEnabled: v })}
        />
        <View style={styles.inner}>
          <Text style={styles.label}>Velocidade da fala</Text>
          <Segmented
            options={RATE_OPTIONS}
            value={String(settings.speechRate)}
            onChange={(v) => update({ speechRate: Number(v) })}
          />
          <Button
            small
            variant="outline"
            icon="volume-up"
            title="Testar voz"
            onPress={() => speak('Em 300 metros, vire à direita na Rua das Flores.', { rate: settings.speechRate })}
            style={{ alignSelf: 'flex-start' }}
          />
          {!ptVoice ? (
            <Banner
              icon="warning-amber"
              tone="warning"
              text="Não encontramos voz em português. Instale-a nas configurações de “Texto para fala” do aparelho."
            />
          ) : null}
        </View>
      </Card>

      <SectionTitle>Navegação</SectionTitle>
      <Card style={styles.list}>
        <ToggleRow
          icon="explore"
          title="Próximo ponto sempre para cima"
          subtitle="O mapa fica plano e aponta para a próxima manobra. Desligado, o mapa gira com a rota, inclinado. Também dá para trocar pela bússola na navegação."
          value={settings.navOrientation === 'next'}
          onValueChange={(v) => update({ navOrientation: v ? 'next' : 'route' })}
        />
        <ToggleRow
          icon="alt-route"
          title="Recalcular ao sair da rota"
          subtitle="Quando houver internet, calcula um caminho de volta para a rota salva"
          value={settings.autoReroute}
          onValueChange={(v) => update({ autoReroute: v })}
        />
        <View style={styles.inner}>
          <Text style={styles.label}>Distância para considerar “fora da rota”</Text>
          <Segmented
            options={OFF_ROUTE_OPTIONS}
            value={String(settings.offRouteMeters)}
            onChange={(v) => update({ offRouteMeters: Number(v) })}
          />
        </View>
      </Card>

      <SectionTitle>Mapas offline</SectionTitle>
      <Card style={styles.gap}>
        <Text style={styles.label}>Largura da faixa baixada em volta da rota (para cada lado)</Text>
        <Segmented
          options={CORRIDOR_OPTIONS}
          value={String(settings.corridorMeters)}
          onChange={(v) => update({ corridorMeters: Number(v) })}
        />
        <Text style={styles.note}>
          Faixas maiores mostram mais ruas em volta, mas ocupam mais espaço. Vale para os próximos downloads.
        </Text>
        <View style={styles.storage}>
          <MaterialIcons name="sd-storage" size={22} color={colors.textSecondary} />
          <Text style={styles.storageText}>
            {withMaps.length === 0
              ? 'Nenhum mapa offline baixado.'
              : `${formatBytes(used)} em ${withMaps.length} ${withMaps.length === 1 ? 'rota' : 'rotas'}`}
          </Text>
        </View>
        {withMaps.length > 0 ? (
          <Button small variant="danger" icon="delete-sweep" title="Apagar todos os mapas offline" onPress={removeAllMaps} />
        ) : null}
      </Card>

      <SectionTitle>Sobre</SectionTitle>
      <Card style={styles.gap}>
        <Text style={styles.about}>
          MapsOffline {Constants.expoConfig?.version ?? ''} — rotas e mapas guardados só neste aparelho. Exporte suas
          rotas em .json para fazer backup ou levar para outro celular.
        </Text>
        <Credit
          title="Dados do mapa © colaboradores do OpenStreetMap"
          url="https://www.openstreetmap.org/copyright"
        />
        <Credit title="Mapas: OpenFreeMap · OpenMapTiles" url="https://openfreemap.org" />
        <Credit title="Rotas: Valhalla (servidor FOSSGIS)" url="https://valhalla.github.io/valhalla/" />
        <Credit title="Busca de endereços: Photon (Komoot)" url="https://photon.komoot.io" />
        <Credit title="Mapa: MapLibre Native" url="https://maplibre.org" />
      </Card>
    </ScrollView>
  );
}

function Credit({ title, url }: { title: string; url: string }) {
  return (
    <Pressable onPress={() => Linking.openURL(url)} style={styles.credit} accessibilityRole="link">
      <MaterialIcons name="open-in-new" size={16} color={colors.primary} />
      <Text style={styles.creditText}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16 },
  gap: { gap: 12 },
  list: { paddingHorizontal: 0, paddingVertical: 4 },
  inner: { paddingHorizontal: 16, paddingBottom: 14, gap: 10 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  label: { fontSize: 14, color: colors.textSecondary, fontWeight: '600' },
  note: { fontSize: 13, color: colors.textSecondary, lineHeight: 18 },
  noteOut: { fontSize: 13, color: colors.textSecondary, lineHeight: 18, marginTop: 8, paddingHorizontal: 4 },
  storage: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  storageText: { fontSize: 15, color: colors.text },
  about: { fontSize: 14, color: colors.text, lineHeight: 20 },
  credit: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  creditText: { fontSize: 14, color: colors.primary },
});
