/** User-Agent único do app (exigido pelos serviços gratuitos do OpenStreetMap). */
export const USER_AGENT = 'MapsOfflineApp/1.0 (React Native; offline route navigation)';

export class HttpError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Garante um intervalo mínimo entre requisições ao mesmo serviço. */
export class Throttle {
  private last = 0;
  private chain: Promise<void> = Promise.resolve();
  constructor(private minIntervalMs: number) {}

  wait(): Promise<void> {
    const run = this.chain.then(async () => {
      const delay = this.last + this.minIntervalMs - Date.now();
      if (delay > 0) await sleep(delay);
      this.last = Date.now();
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
}

export interface FetchJsonOptions extends Omit<RequestInit, 'signal'> {
  timeoutMs?: number;
  throttle?: Throttle;
  signal?: AbortSignal;
  /** Aceita respostas de erro (4xx) que tragam JSON, ex.: erros do Valhalla. */
  allowErrorJson?: boolean;
}

export async function fetchJson<T>(url: string, opts: FetchJsonOptions = {}): Promise<T> {
  const { timeoutMs = 20000, throttle, signal, allowErrorJson, headers, ...init } = opts;
  if (throttle) await throttle.wait();
  if (signal?.aborted) throw new HttpError('Cancelado');
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
        ...(headers as Record<string, string> | undefined),
      },
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      if (allowErrorJson && json && typeof json === 'object') return json as T;
      if (res.status === 429) {
        throw new HttpError('Muitas buscas seguidas no servidor gratuito. Aguarde alguns segundos e tente de novo.', 429);
      }
      if (res.status >= 500) {
        throw new HttpError(`O servidor está indisponível no momento (erro ${res.status}). Tente mais tarde.`, res.status);
      }
      throw new HttpError(`O servidor respondeu com erro ${res.status}.`, res.status);
    }
    if (json === null) throw new HttpError('Resposta inválida do servidor.');
    return json as T;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (signal?.aborted) throw new HttpError('Cancelado');
    if ((e as Error)?.name === 'AbortError') {
      throw new HttpError('O servidor demorou demais para responder. Tente novamente.');
    }
    throw new HttpError('Não foi possível conectar ao servidor. Verifique sua internet.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export const trimSlash = (url: string) => url.trim().replace(/\/+$/, '');
