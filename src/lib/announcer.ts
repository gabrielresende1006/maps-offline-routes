import type { Maneuver, TravelProfile } from '../types';
import { spokenDistance } from './format';
import { MT } from './maneuvers';
import type { NavProgress } from './navEngine';

interface Thresholds {
  farMin: number;
  farMax: number;
  nearMin: number;
  nearMax: number;
  minSpeed: number;
}

const THRESHOLDS: Record<TravelProfile, Thresholds> = {
  auto: { farMin: 250, farMax: 1200, nearMin: 60, nearMax: 160, minSpeed: 8 },
  motorcycle: { farMin: 250, farMax: 1200, nearMin: 60, nearMax: 160, minSpeed: 8 },
  bicycle: { farMin: 120, farMax: 400, nearMin: 30, nearMax: 60, minSpeed: 4 },
  pedestrian: { farMin: 60, farMax: 150, nearMin: 15, nearMax: 25, minSpeed: 1.3 },
};

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const stripDot = (s: string) => s.replace(/[.\s]+$/, '');
const lowerFirst = (s: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/**
 * Decide o que falar a cada atualização de posição:
 *  - aviso antecipado ("Em 300 metros, vire à direita...")
 *  - instrução no momento da manobra
 *  - "Continue por 2 km" logo após uma manobra quando a próxima está longe
 */
export class Announcer {
  private spoken = new Set<string>();
  private lastNext = -1;
  private wasOffRoute = false;
  private arrivedSpoken = false;
  private generation = 0;
  private t: Thresholds;

  constructor(profile: TravelProfile) {
    this.t = THRESHOLDS[profile];
  }

  /** Chamar quando a rota mudar (ex.: desvio recalculado). */
  reset() {
    this.spoken.clear();
    this.lastNext = -1;
    this.wasOffRoute = false;
    this.generation++;
  }

  private key(i: number, stage: string) {
    return `${this.generation}:${i}:${stage}`;
  }

  private once(i: number, stage: string): boolean {
    const k = this.key(i, stage);
    if (this.spoken.has(k)) return false;
    this.spoken.add(k);
    return true;
  }

  distances(speed: number) {
    const v = Math.max(speed, this.t.minSpeed);
    return {
      far: clamp(v * 25, this.t.farMin, this.t.farMax),
      near: clamp(v * 7, this.t.nearMin, this.t.nearMax),
    };
  }

  update(progress: NavProgress, maneuvers: Maneuver[]): string | null {
    if (progress.arrived) {
      if (this.arrivedSpoken) return null;
      this.arrivedSpoken = true;
      return 'Você chegou ao destino.';
    }
    if (progress.offRoute) {
      if (this.wasOffRoute) return null;
      this.wasOffRoute = true;
      return 'Você saiu da rota.';
    }
    if (this.wasOffRoute) {
      this.wasOffRoute = false;
      this.lastNext = progress.nextIndex;
      return 'Você voltou para a rota.';
    }

    const i = progress.nextIndex;
    if (i < 0 || !maneuvers[i]) return null;
    const m = maneuvers[i];
    const d = progress.distanceToNext;
    const { far, near } = this.distances(progress.speed);

    if (i !== this.lastNext) {
      const hadPrevious = this.lastNext !== -1;
      this.lastNext = i;
      if (hadPrevious && d > far + 300 && this.once(i, 'post')) {
        const cur = maneuvers[i - 1];
        return cur?.verbalPost ?? `Continue por ${spokenDistance(d)}.`;
      }
    }

    if (d <= near) {
      this.spoken.add(this.key(i, 'alert'));
      if (this.once(i, 'pre')) return m.verbalPre ?? `${m.instruction}.`;
      return null;
    }
    if (d <= far && this.once(i, 'alert')) {
      // Manobra muito perto (ou saída de rotatória): fala só na hora, evitando aviso duplo.
      if (d <= near * 1.6 || m.type === MT.RoundaboutExit) return null;
      const text = stripDot(m.verbalAlert ?? m.verbalPre ?? m.instruction);
      return `Em ${spokenDistance(d)}, ${lowerFirst(text)}.`;
    }
    return null;
  }
}
