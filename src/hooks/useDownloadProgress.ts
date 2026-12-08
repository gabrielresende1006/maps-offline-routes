import { useCallback, useSyncExternalStore } from 'react';

import { offlineMaps } from '../services/offlineMaps';

/** Progresso ao vivo do download do mapa offline de uma rota. */
export function useDownloadProgress(routeId: string | undefined) {
  const subscribe = useCallback(
    (onChange: () => void) =>
      offlineMaps.subscribe((p) => {
        if (p.routeId === routeId) onChange();
      }),
    [routeId],
  );
  const getSnapshot = useCallback(() => (routeId ? offlineMaps.getProgress(routeId) : undefined), [routeId]);
  const progress = useSyncExternalStore(subscribe, getSnapshot);
  const active = progress?.status === 'preparing' || progress?.status === 'downloading';
  return { progress, active };
}
