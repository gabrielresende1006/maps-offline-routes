import { Alert, Platform } from 'react-native';

import { importRoutesFromFile, saveRoutesToFolder, shareRoutes } from '../services/exportImport';
import type { SavedRoute } from '../types';

const msg = (e: unknown, fallback: string) => (e as Error)?.message || fallback;

/** Exporta rotas para .json: compartilhar (todas as plataformas) ou salvar numa pasta (Android). */
export function askExport(routes: SavedRoute[]) {
  if (routes.length === 0) {
    Alert.alert('Exportar rotas', 'Nenhuma rota para exportar.');
    return;
  }
  const share = () => {
    shareRoutes(routes).catch((e) => Alert.alert('Exportar rotas', msg(e, 'Não foi possível exportar.')));
  };
  if (Platform.OS !== 'android') {
    share();
    return;
  }
  const what = routes.length === 1 ? `a rota "${routes[0].name}"` : `${routes.length} rotas`;
  Alert.alert('Exportar rotas', `Gerar um arquivo .json com ${what}.`, [
    { text: 'Cancelar', style: 'cancel' },
    {
      text: 'Salvar em pasta',
      onPress: () => {
        saveRoutesToFolder(routes)
          .then((name) => {
            if (name) Alert.alert('Exportar rotas', `Arquivo salvo: ${name}`);
          })
          .catch((e) => Alert.alert('Exportar rotas', msg(e, 'Não foi possível salvar o arquivo.')));
      },
    },
    { text: 'Compartilhar', onPress: share },
  ]);
}

/** Abre o seletor de arquivos e importa rotas de um .json, mostrando o resultado. */
export async function runImport(online: boolean) {
  try {
    const res = await importRoutesFromFile();
    if (!res) return;
    const parts: string[] = [];
    if (res.added > 0) {
      let line = res.added === 1 ? '1 rota importada' : `${res.added} rotas importadas`;
      if (res.copies > 0) line += ` (${res.copies} como cópia, pois já existiam)`;
      parts.push(`${line}.`);
      parts.push(
        online
          ? 'Para usar sem internet, abra a rota e toque em "Baixar mapa".'
          : 'Quando estiver online, abra a rota e toque em "Baixar mapa" para usá-la sem internet.',
      );
    }
    if (res.errors.length > 0) {
      const shown = res.errors.slice(0, 5).map((e) => `• ${e}`);
      if (res.errors.length > 5) shown.push(`• e mais ${res.errors.length - 5}…`);
      parts.push(`Itens ignorados:\n${shown.join('\n')}`);
    }
    if (parts.length === 0) parts.push('Nenhuma rota encontrada no arquivo.');
    Alert.alert('Importar rotas', parts.join('\n\n'));
  } catch (e) {
    Alert.alert('Importar rotas', msg(e, 'Não foi possível ler o arquivo.'));
  }
}
