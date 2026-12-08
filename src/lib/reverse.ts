import type { LngLat, Maneuver, RoutePath } from '../types';
import { spokenDistance } from './format';
import { angleDiff, bearing, cumulativeDistances, pointAtDistance, segmentBearing } from './geo';
import { buildInstruction, isDestinationType, MT, streetOf, turnTypeFromAngle } from './maneuvers';
import { decodePolyline, encodePolyline } from './polyline';

/** Distância (m) usada para medir o rumo antes e depois de um ponto de manobra. */
const PROBE_M = 15;

function turnAt(coords: LngLat[], cum: number[], idx: number): number {
  const d = cum[idx];
  const total = cum[cum.length - 1];
  const here = coords[idx];
  const before = pointAtDistance(coords, cum, Math.max(0, d - PROBE_M)).point;
  const after = pointAtDistance(coords, cum, Math.min(total, d + PROBE_M)).point;
  const bIn = d > 0.5 ? bearing(before, here) : segmentBearing(coords, Math.max(0, idx - 1));
  const bOut = total - d > 0.5 ? bearing(here, after) : segmentBearing(coords, idx);
  return angleDiff(bIn, bOut);
}

interface ReverseEvent {
  index: number;
  type: number;
  street?: string;
}

/**
 * Gera a rota de volta no próprio aparelho, percorrendo o mesmo trajeto da ida
 * ao contrário. As curvas são recalculadas pela geometria e os nomes das ruas
 * vêm das manobras da ida. Usada quando não há volta calculada pelo Valhalla
 * (ex.: rota importada sem volta) — não respeita mão de direção.
 */
export function mirrorPath(forward: RoutePath): RoutePath {
  const fwd = decodePolyline(forward.polyline);
  const n = fwd.length;
  const coords = fwd.slice().reverse();
  const cum = cumulativeDistances(coords);
  const total = n > 0 ? cum[n - 1] : 0;
  const secondsPerMeter =
    forward.distance > 0 && forward.duration > 0 ? forward.duration / forward.distance : 0.1;
  const rev = (i: number) => n - 1 - i;

  const travel = forward.maneuvers.filter((m) => !isDestinationType(m.type));
  const events: ReverseEvent[] = [];
  events.push({ index: 0, type: MT.Start, street: streetOf(travel[travel.length - 1]) });

  for (let k = travel.length - 1; k >= 1; k--) {
    const cur = travel[k];
    const prev = travel[k - 1];
    const r = rev(Math.min(Math.max(cur.beginShapeIndex, 0), n - 1));
    const last = events[events.length - 1];
    if (r <= last.index || r >= n - 1) continue;

    let type: number;
    let street = streetOf(prev);
    if (cur.type === MT.RoundaboutExit) {
      // Na volta, o ponto de saída da rotatória vira o ponto de entrada.
      type = MT.RoundaboutEnter;
      street = streetOf(travel[k - 2]) ?? street;
    } else if (cur.type === MT.RoundaboutEnter) {
      type = MT.RoundaboutExit;
    } else {
      type = turnTypeFromAngle(turnAt(coords, cum, r));
    }
    if (type === MT.Continue && (!street || street === last.street)) continue;
    events.push({ index: r, type, street });
  }
  if (n > 1) events.push({ index: n - 1, type: MT.Destination });

  const maneuvers: Maneuver[] = events.map((ev, i) => {
    const next = events[i + 1];
    const end = next ? next.index : ev.index;
    const length = next ? cum[end] - cum[ev.index] : 0;
    const b = segmentBearing(coords, ev.index);
    const isDest = ev.type === MT.Destination;
    const instruction = isDest ? 'Você chegou ao destino' : buildInstruction(ev.type, ev.street, { bearing: b });
    return {
      type: ev.type,
      instruction,
      verbalAlert: isDest ? 'Você vai chegar ao destino.' : `${instruction}.`,
      verbalPre: isDest ? 'O destino está logo à frente.' : `${instruction}.`,
      verbalPost: length > 0 ? `Continue por ${spokenDistance(length)}.` : undefined,
      streetNames: ev.street ? [ev.street] : undefined,
      beginShapeIndex: ev.index,
      endShapeIndex: end,
      length,
      time: length * secondsPerMeter,
      bearingAfter: Math.round(b),
    };
  });

  return {
    polyline: encodePolyline(coords, 6),
    maneuvers,
    distance: total,
    duration: total * secondsPerMeter,
    source: 'mirror',
    hasToll: forward.hasToll,
    hasHighway: forward.hasHighway,
    hasFerry: forward.hasFerry,
  };
}
