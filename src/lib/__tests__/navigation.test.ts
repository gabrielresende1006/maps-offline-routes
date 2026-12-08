import { describe, expect, it } from '@jest/globals';

import { Announcer } from '../announcer';
import { cumulativeDistances, destinationPoint, haversine, pointAtDistance } from '../geo';
import { isDestinationType, MT } from '../maneuvers';
import { NavigationSession, prepareFromCoords, prepareRoute, spliceDetour } from '../navEngine';
import { decodePolyline } from '../polyline';
import { mirrorPath } from '../reverse';
import { buildExportFile, parseImportText } from '../routeFile';
import { RouteSimulator } from '../simulator';
import { buildOfflineStyle, collectFonts, localizeStyle, type StyleJson } from '../styles';
import { buildRouteRequest, parseRouteResponse, ValhallaError } from '../valhalla';
import type { SavedRoute } from '../../types';
import { fixtures } from './fixtures';

const options = { avoidTolls: false, avoidHighways: false, avoidFerries: false };

describe('valhalla', () => {
  it('monta a requisição com paradas "through" e alternativas só com 2 pontos', () => {
    const two = buildRouteRequest({
      locations: [{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }],
      profile: 'auto',
      options: { ...options, avoidTolls: true },
      alternates: 2,
    });
    expect(two.alternates).toBe(2);
    expect((two.costing_options as Record<string, Record<string, unknown>>).auto.use_tolls).toBe(0);
    const three = buildRouteRequest({
      locations: [{ lat: 1, lon: 2 }, { lat: 2, lon: 3 }, { lat: 3, lon: 4 }],
      profile: 'bicycle',
      options,
      alternates: 2,
      variant: 'bikePaths',
    });
    expect(three.alternates).toBeUndefined();
    const locs = three.locations as { type: string }[];
    expect(locs.map((l) => l.type)).toEqual(['break', 'through', 'break']);
  });

  it('lê a resposta com alternativas', () => {
    const { main, alternates } = parseRouteResponse(fixtures.autoAlternates);
    expect(alternates.length).toBeGreaterThanOrEqual(1);
    expect(main.coords.length).toBeGreaterThan(10);
    expect(main.path.distance).toBeCloseTo(3485, -1);
    const ms = main.path.maneuvers;
    expect(isDestinationType(ms[ms.length - 1].type)).toBe(true);
    for (const m of ms) {
      expect(m.beginShapeIndex).toBeLessThan(main.coords.length);
      expect(m.instruction.length).toBeGreaterThan(0);
    }
    // a polyline re-codificada decodifica nos mesmos pontos
    expect(decodePolyline(main.path.polyline)).toEqual(main.coords);
  });

  it('traduz rotatórias para o português', () => {
    const { main } = parseRouteResponse(fixtures.autoThrough);
    const roundabout = main.path.maneuvers.find((m) => m.type === MT.RoundaboutEnter);
    expect(roundabout?.instruction).toBe('Na rotatória, pegue a 4ª saída para Avenida Nove de Julho');
    expect(main.path.maneuvers.every((m) => !/\bEnter\b|\bexit\b/.test(m.instruction))).toBe(true);
  });

  it('transforma erros do servidor em mensagens', () => {
    expect(() => parseRouteResponse({ error_code: 171, error: 'No suitable edges near location' })).toThrow(ValhallaError);
  });
});

describe('volta espelhada', () => {
  it('inverte geometria e gera manobras coerentes', () => {
    const { main } = parseRouteResponse(fixtures.autoThrough);
    const back = mirrorPath(main.path);
    const coords = decodePolyline(back.polyline);
    expect(coords[0]).toEqual(main.coords[main.coords.length - 1]);
    expect(coords[coords.length - 1]).toEqual(main.coords[0]);
    expect(back.maneuvers[0].type).toBe(MT.Start);
    expect(back.maneuvers[back.maneuvers.length - 1].type).toBe(MT.Destination);
    for (let i = 1; i < back.maneuvers.length; i++) {
      expect(back.maneuvers[i].beginShapeIndex).toBeGreaterThan(back.maneuvers[i - 1].beginShapeIndex);
    }
    expect(back.distance).toBeCloseTo(main.path.distance, -2);
    expect(back.source).toBe('mirror');
  });
});

function drive(route: ReturnType<typeof prepareRoute>, speed: number) {
  const session = new NavigationSession(route, { offRouteMeters: 40 });
  const sim = new RouteSimulator(route, speed);
  const announcer = new Announcer('auto');
  const spoken: string[] = [];
  let last = session.update(sim.step(0));
  let steps = 0;
  let maxOff = false;
  while (!last.arrived && steps < 10000) {
    last = session.update(sim.step(1));
    maxOff = maxOff || last.offRoute;
    const say = announcer.update(last, route.maneuvers);
    if (say) spoken.push(say);
    steps++;
  }
  return { last, spoken, steps, maxOff };
}

describe('motor de navegação', () => {
  it('percorre a rota inteira, avisa as manobras e detecta a chegada', () => {
    const { main } = parseRouteResponse(fixtures.autoThrough);
    const route = prepareRoute(main.path);
    const { last, spoken, maxOff } = drive(route, 12);
    expect(last.arrived).toBe(true);
    expect(maxOff).toBe(false);
    expect(spoken[spoken.length - 1]).toBe('Você chegou ao destino.');
    expect(spoken.some((s) => s.startsWith('Em '))).toBe(true);
    expect(spoken.some((s) => s.includes('rotatória'))).toBe(true);
  });

  it('calcula distância e tempo restantes de forma decrescente', () => {
    const { main } = parseRouteResponse(fixtures.autoAlternates);
    const route = prepareRoute(main.path);
    const session = new NavigationSession(route, { offRouteMeters: 40 });
    const sim = new RouteSimulator(route, 10);
    let prev = session.update(sim.step(0));
    expect(prev.remainingDistance).toBeCloseTo(route.total, 0);
    for (let i = 0; i < 50; i++) {
      const p = session.update(sim.step(2));
      expect(p.remainingDistance).toBeLessThanOrEqual(prev.remainingDistance + 0.5);
      expect(p.remainingTime).toBeLessThanOrEqual(prev.remainingTime + 0.5);
      prev = p;
    }
  });

  it('detecta saída da rota e oferece ponto de retorno', () => {
    const { main } = parseRouteResponse(fixtures.autoAlternates);
    const route = prepareRoute(main.path);
    const session = new NavigationSession(route, { offRouteMeters: 40 });
    const at = pointAtDistance(route.coords, route.cum, 800);
    session.update({ lon: at.point[0], lat: at.point[1], accuracy: 5 });
    const away = destinationPoint(at.point, at.bearing + 90, 250);
    let p = session.update({ lon: away[0], lat: away[1], accuracy: 5 });
    p = session.update({ lon: away[0], lat: away[1], accuracy: 5 });
    p = session.update({ lon: away[0], lat: away[1], accuracy: 5 });
    expect(p.offRoute).toBe(true);
    const rejoin = session.rejoinPoint(away);
    expect(rejoin.distance).toBeGreaterThan(100);
    expect(haversine(rejoin.point, away)).toBeCloseTo(rejoin.distance, -1);
  });

  it('emenda um desvio com o resto da rota', () => {
    const { main } = parseRouteResponse(fixtures.autoAlternates);
    const route = prepareRoute(main.path);
    const joinAlong = 1500;
    const join = pointAtDistance(route.coords, route.cum, joinAlong).point;
    const start = destinationPoint(join, 0, 300);
    const detourCoords = [start, join];
    const cum = cumulativeDistances(detourCoords);
    const detour = [
      { type: MT.Start, instruction: 'Siga', beginShapeIndex: 0, endShapeIndex: 1, length: cum[1], time: 30 },
      { type: MT.Destination, instruction: 'Chegou', beginShapeIndex: 1, endShapeIndex: 1, length: 0, time: 0 },
    ];
    const spliced = spliceDetour(route, detourCoords, detour, joinAlong);
    expect(spliced.coords[0]).toEqual(start);
    expect(spliced.total).toBeCloseTo(cum[1] + (route.total - joinAlong), -1);
    const last = spliced.maneuvers[spliced.maneuvers.length - 1];
    expect(isDestinationType(last.type)).toBe(true);
    for (let i = 1; i < spliced.maneuvers.length; i++) {
      expect(spliced.maneuvers[i].beginShapeIndex).toBeGreaterThanOrEqual(spliced.maneuvers[i - 1].beginShapeIndex);
      expect(spliced.maneuvers[i].beginShapeIndex).toBeLessThan(spliced.coords.length);
    }
    const { last: end } = drive(spliced, 12);
    expect(end.arrived).toBe(true);
  });

  it('funciona com rota mínima de 2 pontos', () => {
    const coords = [[-46.63, -23.55], [-46.631, -23.551]] as [number, number][];
    const route = prepareFromCoords(coords, [
      { type: MT.Start, instruction: 'Siga', beginShapeIndex: 0, endShapeIndex: 1, length: 150, time: 20 },
      { type: MT.Destination, instruction: 'Chegou', beginShapeIndex: 1, endShapeIndex: 1, length: 0, time: 0 },
    ]);
    expect(drive(route, 5).last.arrived).toBe(true);
  });
});

describe('exportar e importar', () => {
  const { main, alternates } = parseRouteResponse(fixtures.autoAlternates);
  const route: SavedRoute = {
    id: 'abc',
    name: 'Casa → Trabalho',
    profile: 'auto',
    options,
    variant: 'default',
    waypoints: [
      { id: 'a', lat: -23.5505, lon: -46.634, name: 'Praça da Sé' },
      { id: 'b', lat: -23.5614, lon: -46.6559, name: 'MASP' },
    ],
    forward: main.path,
    backward: alternates[0].path,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    offline: {
      tileTemplate: 'x',
      tileMaxZoom: 14,
      attribution: '',
      styleId: 'liberty',
      bufferMeters: 1000,
      totalTiles: 1,
      downloadedTiles: 1,
      bytes: 1,
      complete: true,
      updatedAt: '',
    },
  };

  it('exporta sem os dados do mapa offline e importa de volta', () => {
    const file = buildExportFile([route]);
    const text = JSON.stringify(file);
    expect(text).not.toContain('tileTemplate');
    const { routes, errors } = parseImportText(text);
    expect(errors).toEqual([]);
    expect(routes).toHaveLength(1);
    expect(routes[0].name).toBe(route.name);
    expect(routes[0].forward.polyline).toBe(route.forward.polyline);
    expect(routes[0].backward.polyline).toBe(route.backward.polyline);
  });

  it('gera a volta quando o arquivo não tem', () => {
    const { backward: _b, ...noBack } = buildExportFile([route]).routes[0];
    const { routes } = parseImportText(JSON.stringify(noBack));
    expect(routes).toHaveLength(1);
    expect(routes[0].backward.source).toBe('mirror');
  });

  it('rejeita arquivos inválidos com mensagens claras', () => {
    expect(parseImportText('isso não é json').errors[0]).toMatch(/JSON/);
    expect(parseImportText('{"routes":[{"name":"x"}]}').errors[0]).toMatch(/pontos/);
  });
});

describe('estilos', () => {
  it('localiza os rótulos e monta o estilo offline', () => {
    const style = fixtures.liberty as StyleJson;
    const localized = localizeStyle(style);
    expect(JSON.stringify(localized)).not.toContain('"name_en"');
    expect(JSON.stringify(localized)).toContain('"name:pt"');
    const fonts = collectFonts(localized);
    expect(fonts).toContain('Noto Sans Regular');
    const offline = buildOfflineStyle(localized, {
      tilesUrl: 'file:///x/tiles/{z}/{x}/{y}.pbf',
      spriteUrl: 'file:///x/sprites/ofm',
      glyphsUrl: 'file:///x/fonts/{fontstack}/{range}.pbf',
      maxzoom: 14,
      attribution: 'OSM',
    });
    expect(Object.keys(offline.sources)).toEqual(['openmaptiles']);
    expect(offline.layers.every((l) => !l.source || l.source === 'openmaptiles')).toBe(true);
    expect(JSON.stringify(offline)).not.toContain('Noto Sans Regular');
    expect(JSON.stringify(offline)).toContain('NotoSansRegular');
    expect(offline.glyphs).toBe('file:///x/fonts/{fontstack}/{range}.pbf');
  });
});
