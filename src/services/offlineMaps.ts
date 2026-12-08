import { Directory, File, Paths } from 'expo-file-system';

import { decodePolyline } from '../lib/polyline';
import { buildOfflineStyle, collectFonts, fontAlias, spriteBaseUrl, type StyleJson } from '../lib/styles';
import { planRouteTiles, tileUrl, type TileCoord } from '../lib/tiles';
import type { MapStyleId, OfflineMapInfo, SavedRoute } from '../types';
import { fetchJson, USER_AGENT } from './http';
import { DEFAULT_ATTRIBUTION, fetchStyleJson, TILEJSON_URL } from './mapStyle';
import { getRoute, setOfflineInfo } from './routesRepo';

/*
 * Mapas offline por rota.
 *
 * Os tiles vetoriais do OpenFreeMap são baixados só no "corredor" em volta da
 * rota (ida e volta) e gravados como arquivos:
 *   documentos/offline/routes/<id>/tiles/{z}/{x}/{y}.pbf
 *   documentos/offline/routes/<id>/style.json
 *   documentos/offline/assets/{sprites,fonts}/...   (compartilhados)
 * Na navegação, o mapa usa um estilo que aponta para esses arquivos (file://),
 * então funciona 100% sem internet.
 *
 * Regras de uso do OpenFreeMap para downloads offline: no máximo 3.000 tiles e
 * 50 MB por download, até 4 requisições em paralelo e User-Agent identificando
 * o app. Rotas maiores são baixadas em partes, cada uma iniciada pelo usuário.
 */

export const MAX_TILES_PER_SESSION = 3000;
export const MAX_BYTES_PER_SESSION = 48 * 1024 * 1024;
const CONCURRENCY = 4;
/** Faixas de caracteres das fontes (latim, acentos e pontuação). */
const GLYPH_RANGES = ['0-255', '256-511', '512-767', '768-1023', '8192-8447', '8448-8703'];

export type DownloadStatus = 'preparing' | 'downloading' | 'paused' | 'done' | 'error' | 'cancelled';

export interface DownloadProgress {
  routeId: string;
  status: DownloadStatus;
  total: number;
  done: number;
  failed: number;
  bytes: number;
  message?: string;
}

const offlineRoot = () => new Directory(Paths.document, 'offline');
const assetsDir = () => new Directory(offlineRoot(), 'assets');
const routeDir = (id: string) => new Directory(offlineRoot(), 'routes', id);
const tilesDir = (id: string) => new Directory(routeDir(id), 'tiles');
const uriBase = (d: Directory) => d.uri.replace(/\/+$/, '');
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Pasta local e nome-base do sprite, derivados da URL remota. */
function spriteLocal(remote: string): { dir: Directory; name: string } {
  const path = remote.replace(/^[a-z]+:\/\/[^/]+\//i, '').split(/[?#]/)[0];
  const parts = path.split('/').filter(Boolean);
  const name = (parts.pop() ?? 'sprite').replace(/[^A-Za-z0-9_-]/g, '_');
  const dirName = parts.join('_').replace(/[^A-Za-z0-9_-]/g, '_') || 'default';
  return { dir: new Directory(assetsDir(), 'sprites', dirName), name };
}

type Listener = (p: DownloadProgress) => void;

class OfflineMapsService {
  private progress = new Map<string, DownloadProgress>();
  private running = new Map<string, Promise<DownloadProgress>>();
  private cancelFlags = new Set<string>();
  private listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getProgress(routeId: string): DownloadProgress | undefined {
    return this.progress.get(routeId);
  }

  isRunning(routeId: string): boolean {
    return this.running.has(routeId);
  }

  private emit(p: DownloadProgress) {
    this.progress.set(p.routeId, p);
    this.listeners.forEach((l) => {
      try {
        l(p);
      } catch {
        // ignora
      }
    });
  }

  cancel(routeId: string) {
    if (this.running.has(routeId)) this.cancelFlags.add(routeId);
  }

  /**
   * Baixa (ou continua baixando) o mapa offline da rota.
   * `refresh` apaga o que existe e baixa a versão mais nova do mapa.
   */
  start(routeId: string, opts: { styleId: MapStyleId; corridorMeters: number; refresh?: boolean }) {
    const existing = this.running.get(routeId);
    if (existing) return existing;
    this.cancelFlags.delete(routeId);
    const task = this.run(routeId, opts).finally(() => {
      this.running.delete(routeId);
      this.cancelFlags.delete(routeId);
    });
    this.running.set(routeId, task);
    return task;
  }

  private async run(
    routeId: string,
    opts: { styleId: MapStyleId; corridorMeters: number; refresh?: boolean },
  ): Promise<DownloadProgress> {
    const route = await getRoute(routeId);
    if (!route) throw new Error('Rota não encontrada');
    this.emit({ routeId, status: 'preparing', total: 0, done: 0, failed: 0, bytes: route.offline?.bytes ?? 0 });

    try {
      let info: OfflineMapInfo;
      const styleFile = new File(routeDir(routeId), 'style.json');
      if (route.offline && !opts.refresh) {
        info = route.offline;
        if (!styleFile.exists) await this.saveStyle(routeId, info.styleId);
      } else {
        this.removeFiles(routeId);
        const tj = await fetchJson<{ tiles?: string[]; maxzoom?: number; attribution?: string }>(TILEJSON_URL, {
          timeoutMs: 15000,
          headers: { 'Cache-Control': 'no-cache' },
        });
        const template = tj.tiles?.[0];
        if (!template) throw new Error('Não foi possível obter o endereço dos mapas.');
        await this.saveStyle(routeId, opts.styleId);
        info = {
          tileTemplate: template,
          tileMaxZoom: Math.min(14, tj.maxzoom ?? 14),
          attribution: tj.attribution || DEFAULT_ATTRIBUTION,
          styleId: opts.styleId,
          bufferMeters: opts.corridorMeters,
          totalTiles: 0,
          downloadedTiles: 0,
          bytes: 0,
          complete: false,
          updatedAt: new Date().toISOString(),
        };
      }

      const style = JSON.parse(await styleFile.text()) as StyleJson;
      await this.ensureAssets(style);

      const lines = [decodePolyline(route.forward.polyline), decodePolyline(route.backward.polyline)];
      const tiles = planRouteTiles(lines, {
        bufferMeters: info.bufferMeters,
        maxZoom: info.tileMaxZoom,
        corridorMinZoom: Math.min(11, info.tileMaxZoom),
        overviewBufferMeters: 5000,
      });
      const tDir = tilesDir(routeId);
      const missing: TileCoord[] = [];
      let present = 0;
      for (const t of tiles) {
        if (new File(tDir, String(t.z), String(t.x), `${t.y}.pbf`).exists) present++;
        else missing.push(t);
      }
      info = { ...info, totalTiles: tiles.length, downloadedTiles: present };
      await setOfflineInfo(routeId, info);

      const progress: DownloadProgress = {
        routeId,
        status: 'downloading',
        total: tiles.length,
        done: present,
        failed: 0,
        bytes: info.bytes,
      };
      this.emit({ ...progress });

      let next = 0;
      let sessionTiles = 0;
      let sessionBytes = 0;
      let stop: 'limit' | 'cancel' | null = null;
      let lastEmit = 0;
      const createdDirs = new Set<string>();

      const worker = async () => {
        while (true) {
          if (this.cancelFlags.has(routeId)) {
            stop = 'cancel';
            return;
          }
          if (next >= missing.length) return;
          if (sessionTiles >= MAX_TILES_PER_SESSION || sessionBytes >= MAX_BYTES_PER_SESSION) {
            stop = stop ?? 'limit';
            return;
          }
          const t = missing[next++];
          sessionTiles++;
          const size = await this.downloadTile(info.tileTemplate, tDir, t, createdDirs);
          if (size < 0) progress.failed++;
          else {
            sessionBytes += size;
            progress.done++;
            progress.bytes += size;
          }
          const now = Date.now();
          if (now - lastEmit > 250) {
            lastEmit = now;
            this.emit({ ...progress });
          }
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));

      const complete = progress.done >= tiles.length;
      info = {
        ...info,
        downloadedTiles: progress.done,
        bytes: progress.bytes,
        complete,
        updatedAt: new Date().toISOString(),
      };
      await setOfflineInfo(routeId, info);

      let status: DownloadStatus;
      let message: string;
      if (complete) {
        status = 'done';
        message = 'Mapa offline pronto.';
      } else if (stop === 'cancel') {
        status = 'cancelled';
        message = 'Download pausado.';
      } else if (stop === 'limit') {
        status = 'paused';
        message = 'Parte concluída. Toque em "Continuar" para baixar a próxima parte.';
      } else {
        status = 'error';
        message = `${progress.failed} partes do mapa falharam. Toque em "Continuar" para tentar de novo.`;
      }
      const final = { ...progress, status, message };
      this.emit(final);
      return final;
    } catch (e) {
      const prev = this.progress.get(routeId);
      const failed: DownloadProgress = {
        routeId,
        status: 'error',
        total: prev?.total ?? 0,
        done: prev?.done ?? 0,
        failed: prev?.failed ?? 0,
        bytes: prev?.bytes ?? 0,
        message: (e as Error)?.message || 'Erro ao baixar o mapa.',
      };
      this.emit(failed);
      return failed;
    }
  }

  private async saveStyle(routeId: string, styleId: MapStyleId): Promise<StyleJson> {
    const style = await fetchStyleJson(styleId);
    const dir = routeDir(routeId);
    dir.create({ intermediates: true, idempotent: true });
    const file = new File(dir, 'style.json');
    if (file.exists) file.delete();
    file.create();
    await file.write(JSON.stringify(style));
    return style;
  }

  /** Sprites (ícones) e fontes usados pelo estilo — baixados uma vez e compartilhados. */
  private async ensureAssets(style: StyleJson) {
    const tasks: { url: string; file: File }[] = [];
    const sprite = spriteBaseUrl(style);
    if (sprite) {
      const { dir, name } = spriteLocal(sprite);
      dir.create({ intermediates: true, idempotent: true });
      for (const suffix of ['', '@2x']) {
        for (const ext of ['json', 'png']) {
          const file = new File(dir, `${name}${suffix}.${ext}`);
          if (!file.exists) tasks.push({ url: `${sprite}${suffix}.${ext}`, file });
        }
      }
    }
    if (typeof style.glyphs === 'string') {
      for (const font of collectFonts(style)) {
        const dir = new Directory(assetsDir(), 'fonts', fontAlias(font));
        dir.create({ intermediates: true, idempotent: true });
        for (const range of GLYPH_RANGES) {
          const file = new File(dir, `${range}.pbf`);
          if (!file.exists) {
            const url = style.glyphs.replace('{fontstack}', encodeURIComponent(font)).replace('{range}', range);
            tasks.push({ url, file });
          }
        }
      }
    }
    let i = 0;
    const worker = async () => {
      while (i < tasks.length) {
        const task = tasks[i++];
        try {
          await File.downloadFileAsync(task.url, task.file, {
            headers: { 'User-Agent': USER_AGENT },
            idempotent: true,
          });
        } catch {
          // sem esse recurso o mapa ainda funciona (só faltam ícones/letras)
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  }

  /** Baixa um tile; devolve o tamanho em bytes ou -1 se falhou. */
  private async downloadTile(template: string, tDir: Directory, t: TileCoord, created: Set<string>): Promise<number> {
    const xDir = new Directory(tDir, String(t.z), String(t.x));
    if (!created.has(xDir.uri)) {
      xDir.create({ intermediates: true, idempotent: true });
      created.add(xDir.uri);
    }
    const file = new File(xDir, `${t.y}.pbf`);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const out = await File.downloadFileAsync(tileUrl(template, t), file, {
          headers: { 'User-Agent': USER_AGENT },
          idempotent: true,
        });
        return out.size ?? 0;
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        if (/\b(404|204)\b/.test(msg)) {
          // Tile inexistente: grava vazio para não tentar de novo.
          if (!file.exists) file.create();
          return 0;
        }
        if (attempt < 2) await sleep(700 * (attempt + 1));
      }
    }
    return -1;
  }

  private removeFiles(routeId: string) {
    const dir = routeDir(routeId);
    if (dir.exists) dir.delete();
  }

  /** Apaga o mapa offline da rota (os arquivos e as informações no banco). */
  async remove(routeId: string, { keepInfo = false } = {}) {
    const task = this.running.get(routeId);
    if (task) {
      this.cancelFlags.add(routeId);
      await task.catch(() => undefined);
    }
    this.removeFiles(routeId);
    this.progress.delete(routeId);
    if (!keepInfo) await setOfflineInfo(routeId, undefined);
  }

  /** Apaga todos os mapas offline (arquivos). */
  async removeAll(routes: SavedRoute[]) {
    for (const r of routes) await this.remove(r.id);
    const root = offlineRoot();
    if (root.exists) root.delete();
  }

  /** Espaço ocupado pelos mapas offline (bytes, aproximado). */
  storageUsed(routes: SavedRoute[]): number {
    return routes.reduce((acc, r) => acc + (r.offline?.bytes ?? 0), 0);
  }

  /** Estilo (JSON) que aponta para os arquivos locais da rota, ou null se não houver mapa offline. */
  async getOfflineStyle(route: SavedRoute): Promise<string | null> {
    if (!route.offline || route.offline.downloadedTiles === 0) return null;
    const styleFile = new File(routeDir(route.id), 'style.json');
    if (!styleFile.exists) return null;
    let style: StyleJson;
    try {
      style = JSON.parse(await styleFile.text()) as StyleJson;
    } catch {
      return null;
    }
    const sprite = spriteBaseUrl(style);
    let spriteUrl: string | undefined;
    if (sprite) {
      const { dir, name } = spriteLocal(sprite);
      if (new File(dir, `${name}.json`).exists) spriteUrl = `${uriBase(dir)}/${name}`;
    }
    const offline = buildOfflineStyle(style, {
      tilesUrl: `${uriBase(tilesDir(route.id))}/{z}/{x}/{y}.pbf`,
      spriteUrl,
      glyphsUrl: `${uriBase(new Directory(assetsDir(), 'fonts'))}/{fontstack}/{range}.pbf`,
      maxzoom: route.offline.tileMaxZoom,
      attribution: route.offline.attribution || DEFAULT_ATTRIBUTION,
    });
    return JSON.stringify(offline);
  }
}

export const offlineMaps = new OfflineMapsService();
