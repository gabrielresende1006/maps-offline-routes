import * as Location from 'expo-location';

import type { LngLat } from '../types';

/** Pede a permissão de localização (se ainda não foi dada). */
export async function ensureLocationPermission(): Promise<boolean> {
  try {
    const current = await Location.getForegroundPermissionsAsync();
    if (current.granted) return true;
    if (!current.canAskAgain) return false;
    const req = await Location.requestForegroundPermissionsAsync();
    return req.granted;
  } catch {
    return false;
  }
}

export async function hasLocationPermission(): Promise<boolean> {
  try {
    return (await Location.getForegroundPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

/**
 * Posição atual (ou a última conhecida, se o GPS demorar).
 * Devolve null sem permissão ou sem sinal.
 */
export async function getCurrentLngLat({ ask = true } = {}): Promise<LngLat | null> {
  const ok = ask ? await ensureLocationPermission() : await hasLocationPermission();
  if (!ok) return null;
  try {
    const pos = await withTimeout(
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      12000,
    );
    if (pos) return [pos.coords.longitude, pos.coords.latitude];
  } catch {
    // tenta a última posição conhecida
  }
  try {
    const last = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60 * 1000 });
    if (last) return [last.coords.longitude, last.coords.latitude];
  } catch {
    // sem posição
  }
  return null;
}

/** Última posição conhecida, sem esperar o GPS (para centralizar o mapa rapidamente). */
export async function getQuickLngLat(): Promise<LngLat | null> {
  if (!(await hasLocationPermission())) return null;
  try {
    const last = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60 * 1000 });
    return last ? [last.coords.longitude, last.coords.latitude] : null;
  } catch {
    return null;
  }
}
