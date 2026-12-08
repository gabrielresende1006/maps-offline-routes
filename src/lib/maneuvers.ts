import type { Maneuver } from '../types';
import { cardinalName } from './geo';

/** Tipos de manobra do Valhalla usados pelo app. */
export const MT = {
  None: 0,
  Start: 1,
  StartRight: 2,
  StartLeft: 3,
  Destination: 4,
  DestinationRight: 5,
  DestinationLeft: 6,
  Becomes: 7,
  Continue: 8,
  SlightRight: 9,
  Right: 10,
  SharpRight: 11,
  UturnRight: 12,
  UturnLeft: 13,
  SharpLeft: 14,
  Left: 15,
  SlightLeft: 16,
  RampStraight: 17,
  RampRight: 18,
  RampLeft: 19,
  ExitRight: 20,
  ExitLeft: 21,
  StayStraight: 22,
  StayRight: 23,
  StayLeft: 24,
  Merge: 25,
  RoundaboutEnter: 26,
  RoundaboutExit: 27,
  FerryEnter: 28,
  FerryExit: 29,
  MergeRight: 37,
  MergeLeft: 38,
} as const;

export const isStartType = (t: number) => t === 1 || t === 2 || t === 3;
export const isDestinationType = (t: number) => t === 4 || t === 5 || t === 6;

export type ManeuverIconName =
  | 'navigation'
  | 'flag'
  | 'straight'
  | 'turn-slight-right'
  | 'turn-slight-left'
  | 'turn-right'
  | 'turn-left'
  | 'turn-sharp-right'
  | 'turn-sharp-left'
  | 'u-turn-right'
  | 'u-turn-left'
  | 'ramp-right'
  | 'ramp-left'
  | 'fork-right'
  | 'fork-left'
  | 'merge'
  | 'roundabout-right'
  | 'directions-boat';

/** Ícone (MaterialIcons) para o tipo de manobra. */
export function maneuverIcon(type: number): ManeuverIconName {
  switch (type) {
    case 1:
    case 2:
    case 3:
      return 'navigation';
    case 4:
    case 5:
    case 6:
      return 'flag';
    case 9:
      return 'turn-slight-right';
    case 16:
      return 'turn-slight-left';
    case 10:
      return 'turn-right';
    case 15:
      return 'turn-left';
    case 11:
      return 'turn-sharp-right';
    case 14:
      return 'turn-sharp-left';
    case 12:
      return 'u-turn-right';
    case 13:
      return 'u-turn-left';
    case 18:
    case 20:
      return 'ramp-right';
    case 19:
    case 21:
      return 'ramp-left';
    case 23:
      return 'fork-right';
    case 24:
      return 'fork-left';
    case 25:
    case 37:
    case 38:
      return 'merge';
    case 26:
    case 27:
      return 'roundabout-right';
    case 28:
    case 29:
      return 'directions-boat';
    default:
      return 'straight';
  }
}

/** Classifica uma mudança de rumo (graus, positivo = direita) em tipo de manobra. */
export function turnTypeFromAngle(delta: number): number {
  const a = Math.abs(delta);
  const right = delta > 0;
  if (a < 20) return MT.Continue;
  if (a < 50) return right ? MT.SlightRight : MT.SlightLeft;
  if (a < 125) return right ? MT.Right : MT.Left;
  if (a < 165) return right ? MT.SharpRight : MT.SharpLeft;
  return right ? MT.UturnRight : MT.UturnLeft;
}

const TURN_PHRASES: Record<number, string> = {
  [MT.Continue]: 'Continue em frente',
  [MT.Becomes]: 'Continue em frente',
  [MT.StayStraight]: 'Continue em frente',
  [MT.SlightRight]: 'Vire levemente à direita',
  [MT.SlightLeft]: 'Vire levemente à esquerda',
  [MT.Right]: 'Vire à direita',
  [MT.Left]: 'Vire à esquerda',
  [MT.SharpRight]: 'Vire acentuadamente à direita',
  [MT.SharpLeft]: 'Vire acentuadamente à esquerda',
  [MT.UturnRight]: 'Faça o retorno',
  [MT.UturnLeft]: 'Faça o retorno',
  [MT.StayRight]: 'Mantenha-se à direita',
  [MT.StayLeft]: 'Mantenha-se à esquerda',
  [MT.RampRight]: 'Pegue a rampa à direita',
  [MT.RampLeft]: 'Pegue a rampa à esquerda',
  [MT.RampStraight]: 'Pegue a rampa em frente',
  [MT.ExitRight]: 'Pegue a saída à direita',
  [MT.ExitLeft]: 'Pegue a saída à esquerda',
  [MT.Merge]: 'Entre na via',
  [MT.MergeRight]: 'Entre na via à direita',
  [MT.MergeLeft]: 'Entre na via à esquerda',
  [MT.FerryEnter]: 'Embarque na balsa',
  [MT.FerryExit]: 'Desembarque da balsa',
};

/** Texto em português para manobras geradas no aparelho (ex.: rota de volta espelhada). */
export function buildInstruction(
  type: number,
  street?: string,
  opts: { bearing?: number; exitCount?: number } = {},
): string {
  const onto = street ? ` para ${street}` : '';
  if (isStartType(type)) {
    const dir = opts.bearing !== undefined ? ` para ${cardinalName(opts.bearing)}` : '';
    return street ? `Siga${dir} pela ${street}` : `Siga${dir}`;
  }
  if (isDestinationType(type)) return 'Você chegou ao destino';
  if (type === MT.RoundaboutEnter) {
    return opts.exitCount
      ? `Na rotatória, pegue a ${opts.exitCount}ª saída${onto}`
      : `Entre na rotatória e saia${onto}`;
  }
  if (type === MT.RoundaboutExit) return `Saia da rotatória${onto}`;
  if (type === MT.Continue || type === MT.Becomes || type === MT.StayStraight) {
    return street ? `Continue pela ${street}` : 'Continue em frente';
  }
  return `${TURN_PHRASES[type] ?? 'Siga'}${onto}`;
}

const REPLACEMENTS: [RegExp, string][] = [
  [/Enter the roundabout and take the (\S+) exit onto (.+)/i, 'Entre na rotatória e pegue a $1 saída para $2'],
  [/Enter the roundabout and take the (\S+) exit/i, 'Entre na rotatória e pegue a $1 saída'],
  [/Enter (.+?) and take the (\S+) exit onto (.+)/i, 'Na rotatória $1, pegue a $2 saída para $3'],
  [/Enter (.+?) and take the (\S+) exit/i, 'Na rotatória $1, pegue a $2 saída'],
  [/Exit the roundabout onto/gi, 'Saia da rotatória para'],
  [/Exit the roundabout/gi, 'Saia da rotatória'],
  [/Then,? in /g, 'Em seguida, em '],
  [/\bThen\b,?/g, 'Em seguida,'],
  [/ exit onto /g, ' saída para '],
  [/\bthe (crosswalk|pedestrian crossing)\b/gi, 'a faixa de pedestres'],
  [/\bthe (sidewalk|walkway|footway)\b/gi, 'a calçada'],
  [/\bthe cycleway\b/gi, 'a ciclovia'],
  [/\bthe (mountain bike trail|trail|path)\b/gi, 'a trilha'],
  [/\bthe (stairs|steps)\b/gi, 'a escada'],
  [/\bthe escalator\b/gi, 'a escada rolante'],
  [/\bthe elevator\b/gi, 'o elevador'],
  [/\bthe ferry\b/gi, 'a balsa'],
  [/\bTurn\b/g, 'Vire'],
  [/\bturn\b/g, 'vire'],
  [/\b(Keep|Bear)\b/g, 'Mantenha-se'],
  [/\btoward\b/g, 'em direção a'],
  [/\bonto\b/g, 'para'],
];

/** Corrige trechos que o Valhalla às vezes devolve em inglês mesmo com idioma pt-BR. */
export function sanitizeText(text: string | undefined): string | undefined {
  if (!text) return text;
  let out = text;
  for (const [re, rep] of REPLACEMENTS) out = out.replace(re, rep);
  return out.replace(/\s+/g, ' ').trim();
}

/** Nome principal da via de uma manobra. */
export function streetOf(m: Pick<Maneuver, 'streetNames'> | undefined): string | undefined {
  return m?.streetNames?.find((s) => s && s.trim().length > 0);
}
