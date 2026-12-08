import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { newId } from '../lib/ids';
import { buildExportFile, exportFileName, parseImportText } from '../lib/routeFile';
import type { SavedRoute } from '../types';
import { routeExists, saveRoute } from './routesRepo';

function writeExportFile(routes: SavedRoute[]): Promise<File> {
  const dir = new Directory(Paths.cache, 'exports');
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, exportFileName(routes));
  if (file.exists) file.delete();
  file.create();
  return file.write(JSON.stringify(buildExportFile(routes), null, 2)).then(() => file);
}

/** Exporta as rotas em um arquivo .json e abre o menu de compartilhar (Drive, WhatsApp, e-mail...). */
export async function shareRoutes(routes: SavedRoute[]): Promise<void> {
  if (routes.length === 0) throw new Error('Nenhuma rota para exportar.');
  const file = await writeExportFile(routes);
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('O compartilhamento não está disponível neste aparelho.');
  }
  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/json',
    dialogTitle: 'Exportar rotas',
    UTI: 'public.json',
  });
}

/** Salva o .json diretamente numa pasta escolhida pelo usuário (Android). */
export async function saveRoutesToFolder(routes: SavedRoute[]): Promise<string | null> {
  if (routes.length === 0) throw new Error('Nenhuma rota para exportar.');
  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync();
  } catch {
    return null; // cancelado
  }
  const name = exportFileName(routes);
  const file = folder.createFile(name, 'application/json');
  await file.write(JSON.stringify(buildExportFile(routes), null, 2));
  return name;
}

export interface ImportResult {
  added: number;
  copies: number;
  errors: string[];
}

/** Abre o seletor de arquivos, lê o .json e salva as rotas válidas. */
export async function importRoutesFromFile(): Promise<ImportResult | null> {
  const res = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (res.canceled || !res.assets?.length) return null;
  const text = await new File(res.assets[0].uri).text();
  const { routes, errors } = parseImportText(text);
  let added = 0;
  let copies = 0;
  for (const r of routes) {
    let route = r;
    if (await routeExists(route.id)) {
      // Nunca sobrescreve uma rota local: importa como cópia.
      route = { ...route, id: newId(), name: `${route.name} (importada)` };
      copies++;
    }
    await saveRoute({ ...route, updatedAt: new Date().toISOString() });
    added++;
  }
  return { added, copies, errors };
}
