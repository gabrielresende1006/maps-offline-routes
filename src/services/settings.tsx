import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import type { AppSettings } from '../types';
import { kvGet, kvSet } from './db';

export const DEFAULT_SETTINGS: AppSettings = {
  valhallaUrl: 'https://valhalla1.openstreetmap.de',
  photonUrl: 'https://photon.komoot.io',
  mapStyle: 'liberty',
  mapType: 'standard',
  navOrientation: 'route',
  voiceEnabled: true,
  speechRate: 1,
  autoReroute: true,
  offRouteMeters: 40,
  corridorMeters: 1000,
};

const KEY = 'settings';

interface SettingsContextValue {
  settings: AppSettings;
  loaded: boolean;
  update: (patch: Partial<AppSettings>) => Promise<void>;
  reset: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue>({
  settings: DEFAULT_SETTINGS,
  loaded: false,
  update: async () => undefined,
  reset: async () => undefined,
});

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const current = useRef<AppSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    let alive = true;
    kvGet<Partial<AppSettings>>(KEY)
      .then((saved) => {
        if (alive && saved) {
          current.current = { ...DEFAULT_SETTINGS, ...saved };
          setSettings(current.current);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const update = useCallback(async (patch: Partial<AppSettings>) => {
    const next = { ...current.current, ...patch };
    current.current = next;
    setSettings(next);
    await kvSet(KEY, next);
  }, []);

  const reset = useCallback(async () => {
    current.current = DEFAULT_SETTINGS;
    setSettings(DEFAULT_SETTINGS);
    await kvSet(KEY, DEFAULT_SETTINGS);
  }, []);

  const value = useMemo(() => ({ settings, loaded, update, reset }), [settings, loaded, update, reset]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  return useContext(SettingsContext);
}
