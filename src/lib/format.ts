import type { TravelProfile } from '../types';

const decimal = (value: number, digits: number) => value.toFixed(digits).replace('.', ',');

/** "350 m", "1,2 km", "38 km" */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters)) return '—';
  const m = Math.max(0, meters);
  if (m < 1000) {
    const rounded = m < 100 ? Math.round(m / 5) * 5 : Math.round(m / 10) * 10;
    if (rounded >= 1000) return '1 km';
    return `${rounded} m`;
  }
  if (m < 10000) return `${decimal(m / 1000, 1)} km`;
  return `${Math.round(m / 1000)} km`;
}

/** "45 s", "12 min", "1 h 05 min" */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return '—';
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return s <= 0 ? '0 min' : '1 min';
  const totalMin = Math.round(s / 60);
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  return `${h} h ${String(min).padStart(2, '0')} min`;
}

/** Hora no formato 24h, ex.: "14:05". */
export function formatClock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? decimal(mb, 1) : Math.round(mb)} MB`;
}

/** Distância falada pela voz: "300 metros", "1,5 quilômetro". */
export function spokenDistance(meters: number): string {
  const m = Math.max(0, meters);
  if (m < 1000) {
    const step = m >= 300 ? 50 : 10;
    const rounded = Math.max(step, Math.round(m / step) * step);
    if (rounded >= 1000) return '1 quilômetro';
    return `${rounded} metros`;
  }
  const km = Math.round(m / 100) / 10;
  if (km === 1) return '1 quilômetro';
  return `${decimal(km, Number.isInteger(km) ? 0 : 1)} quilômetros`;
}

export const PROFILE_LABELS: Record<TravelProfile, string> = {
  auto: 'Carro',
  motorcycle: 'Moto',
  bicycle: 'Bicicleta',
  pedestrian: 'A pé',
};

/** Ícones (MaterialCommunityIcons) por perfil de deslocamento. */
export const PROFILE_ICONS: Record<TravelProfile, 'car' | 'motorbike' | 'bike' | 'walk'> = {
  auto: 'car',
  motorcycle: 'motorbike',
  bicycle: 'bike',
  pedestrian: 'walk',
};

/** Velocidade padrão (m/s) usada no simulador. */
export const PROFILE_SIM_SPEED: Record<TravelProfile, number> = {
  auto: 13.9,
  motorcycle: 13.9,
  bicycle: 5,
  pedestrian: 1.4,
};
