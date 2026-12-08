import { useEffect, useState } from 'react';

import { getRoute, listRoutes, onRoutesChanged } from '../services/routesRepo';
import type { SavedRoute } from '../types';

const errorText = (e: unknown) => (e as Error)?.message ?? 'Erro ao ler as rotas';

/** Lista de rotas salvas, atualizada automaticamente quando algo muda. */
export function useRoutes() {
  const [routes, setRoutes] = useState<SavedRoute[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      listRoutes()
        .then((r) => {
          if (!alive) return;
          setRoutes(r);
          setError(null);
          setLoading(false);
        })
        .catch((e) => {
          if (!alive) return;
          setError(errorText(e));
          setLoading(false);
        });
    load();
    const off = onRoutesChanged(load);
    return () => {
      alive = false;
      off();
    };
  }, []);

  return { routes, loading, error };
}

/** Uma rota salva (null = não encontrada; undefined = carregando). */
export function useRoute(id: string | undefined): SavedRoute | null | undefined {
  const [loaded, setLoaded] = useState<{ id: string; route: SavedRoute | null } | null>(null);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    const load = () =>
      getRoute(id)
        .then((route) => alive && setLoaded({ id, route }))
        .catch(() => alive && setLoaded({ id, route: null }));
    load();
    const off = onRoutesChanged(load);
    return () => {
      alive = false;
      off();
    };
  }, [id]);

  if (!id) return null;
  return loaded?.id === id ? loaded.route : undefined;
}
