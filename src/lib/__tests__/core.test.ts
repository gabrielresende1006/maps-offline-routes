import { describe, expect, it } from '@jest/globals';

import { formatDistance, formatDuration, spokenDistance } from '../format';
import { angleDiff, bearing, haversine, pointAtDistance, cumulativeDistances, projectOnSegment, destinationPoint } from '../geo';
import { buildInstruction, maneuverIcon, MT, sanitizeText, turnTypeFromAngle } from '../maneuvers';
import { decodePolyline, encodePolyline } from '../polyline';
import { latToTileY, lonToTileX, planRouteTiles, tileKey } from '../tiles';
import type { LngLat } from '../../types';

describe('polyline', () => {
  it('decodifica o exemplo clássico do Google (precisão 5)', () => {
    const coords = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5);
    expect(coords).toEqual([
      [-120.2, 38.5],
      [-120.95, 40.7],
      [-126.453, 43.252],
    ]);
  });

  it('codifica e decodifica ida e volta com precisão 6', () => {
    const coords: LngLat[] = [
      [-46.634084, -23.550572],
      [-46.655816, -23.561437],
      [179.999999, -89.999999],
      [-179.5, 85.05],
    ];
    expect(decodePolyline(encodePolyline(coords))).toEqual(coords);
  });
});

describe('geo', () => {
  it('calcula distâncias e rumos', () => {
    const a: LngLat = [-46.634, -23.5505];
    const b: LngLat = [-46.634, -23.5605];
    expect(haversine(a, b)).toBeGreaterThan(1100);
    expect(haversine(a, b)).toBeLessThan(1125);
    expect(bearing(a, b)).toBeCloseTo(180, 0);
    expect(bearing(b, a)).toBeCloseTo(0, 0);
  });

  it('angleDiff é positivo para a direita', () => {
    expect(angleDiff(0, 90)).toBe(90);
    expect(angleDiff(350, 10)).toBe(20);
    expect(angleDiff(10, 350)).toBe(-20);
  });

  it('projeta pontos no segmento', () => {
    const a: LngLat = [0, 0];
    const b: LngLat = [0.01, 0];
    const p: LngLat = [0.005, 0.001];
    const proj = projectOnSegment(p, a, b);
    expect(proj.t).toBeCloseTo(0.5, 2);
    expect(proj.distance).toBeGreaterThan(100);
    expect(proj.distance).toBeLessThan(120);
  });

  it('acha o ponto a uma distância ao longo da linha', () => {
    const coords: LngLat[] = [[0, 0], [0.01, 0], [0.01, 0.01]];
    const cum = cumulativeDistances(coords);
    const half = pointAtDistance(coords, cum, cum[1] / 2);
    expect(half.point[0]).toBeCloseTo(0.005, 4);
    const end = destinationPoint([0, 0], 90, 1000);
    expect(haversine([0, 0], end)).toBeCloseTo(1000, 0);
  });
});

describe('maneuvers', () => {
  it('classifica curvas pelo ângulo', () => {
    expect(turnTypeFromAngle(5)).toBe(MT.Continue);
    expect(turnTypeFromAngle(35)).toBe(MT.SlightRight);
    expect(turnTypeFromAngle(-90)).toBe(MT.Left);
    expect(turnTypeFromAngle(150)).toBe(MT.SharpRight);
    expect(turnTypeFromAngle(-178)).toBe(MT.UturnLeft);
    expect(maneuverIcon(MT.Right)).toBe('turn-right');
    expect(maneuverIcon(26)).toBe('roundabout-right');
  });

  it('gera textos em português', () => {
    expect(buildInstruction(MT.Right, 'Rua Augusta')).toBe('Vire à direita para Rua Augusta');
    expect(buildInstruction(MT.RoundaboutEnter, 'Av. Paulista', { exitCount: 2 })).toBe(
      'Na rotatória, pegue a 2ª saída para Av. Paulista',
    );
    expect(buildInstruction(MT.Start, 'Rua X', { bearing: 0 })).toBe('Siga para norte pela Rua X');
  });

  it('corrige trechos em inglês vindos do Valhalla', () => {
    expect(sanitizeText('Dirija para oeste. Then, in 200 metros, Vire à direita.')).toBe(
      'Dirija para oeste. Em seguida, em 200 metros, Vire à direita.',
    );
    expect(sanitizeText('Mantenha-se à direita para pegar the crosswalk.')).toBe(
      'Mantenha-se à direita para pegar a faixa de pedestres.',
    );
  });
});

describe('format', () => {
  it('formata distâncias e tempos', () => {
    expect(formatDistance(42)).toBe('40 m');
    expect(formatDistance(348)).toBe('350 m');
    expect(formatDistance(1234)).toBe('1,2 km');
    expect(formatDistance(23456)).toBe('23 km');
    expect(formatDuration(30)).toBe('1 min');
    expect(formatDuration(25 * 60)).toBe('25 min');
    expect(formatDuration(3900)).toBe('1 h 05 min');
    expect(spokenDistance(280)).toBe('280 metros');
    expect(spokenDistance(1500)).toBe('1,5 quilômetros');
    expect(spokenDistance(2000)).toBe('2 quilômetros');
  });
});

describe('tiles', () => {
  it('converte coordenadas em tiles', () => {
    expect(lonToTileX(0, 1)).toBe(1);
    expect(latToTileY(0, 1)).toBe(1);
    expect(lonToTileX(-180, 3)).toBe(0);
    expect(lonToTileX(180, 3)).toBe(7);
    expect(latToTileY(85.06, 4)).toBe(0);
  });

  it('planeja os tiles do corredor da rota sem repetir', () => {
    const line: LngLat[] = [
      [-46.634, -23.5505],
      [-46.6559, -23.5614],
    ];
    const tiles = planRouteTiles([line], { bufferMeters: 1000, maxZoom: 14, corridorMinZoom: 11, overviewBufferMeters: 5000 });
    const keys = tiles.map(tileKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(tiles[0]).toEqual({ z: 0, x: 0, y: 0 });
    expect(tiles.some((t) => t.z === 14)).toBe(true);
    expect(tiles.every((t) => t.z <= 14)).toBe(true);
    expect(tiles.length).toBeLessThan(200);
  });
});
