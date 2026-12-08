import { describe, expect, it } from '@jest/globals';

import { angleDiff, destinationPoint } from '../geo';
import {
  lookAheadMeters,
  NavigationSession,
  NEXT_POINT_MIN_M,
  nextPointAhead,
  prepareFromCoords,
  routeBearingAt,
} from '../navEngine';
import {
  classifyPlace,
  filterParams,
  matchesQuery,
  parseCoordinates,
  isShortMapLink,
} from '../places';
import {
  buildHybridStyle,
  buildOfflineStyle,
  SATELLITE_LAYER_ID,
  SATELLITE_SOURCE_ID,
  scaleOpacity,
  type StyleJson,
} from '../styles';
import type { LngLat, Maneuver } from '../../types';

const close = (a: { lat: number; lon: number } | null, lat: number, lon: number, eps = 1e-4) => {
  expect(a).not.toBeNull();
  expect(Math.abs(a!.lat - lat)).toBeLessThan(eps);
  expect(Math.abs(a!.lon - lon)).toBeLessThan(eps);
};

describe('busca: coordenadas e links de localização', () => {
  it('lê coordenadas decimais em vários formatos', () => {
    close(parseCoordinates('-23.5505, -46.6333'), -23.5505, -46.6333);
    close(parseCoordinates('-23.5505,-46.6333'), -23.5505, -46.6333);
    close(parseCoordinates('-23.5505 -46.6333'), -23.5505, -46.6333);
    close(parseCoordinates('-23,5505; -46,6333'), -23.5505, -46.6333);
    close(parseCoordinates('-23,5505, -46,6333'), -23.5505, -46.6333);
  });

  it('lê graus, minutos e segundos (N/S, L/E, O/W)', () => {
    close(parseCoordinates(`23°33'01.8"S 46°38'02.2"W`), -23.5505, -46.63394, 1e-3);
    close(parseCoordinates(`23°33'01.8"S 46°38'02.2"O`), -23.5505, -46.63394, 1e-3);
    close(parseCoordinates('23.5505 S, 46.6333 W'), -23.5505, -46.6333);
    close(parseCoordinates(`S 23° 33.03' W 46° 38.04'`), -23.5505, -46.634, 1e-3);
    close(parseCoordinates(`-23°33'01.8", -46°38'02.2"`), -23.5505, -46.63394, 1e-3);
    close(parseCoordinates('22°54′S 43°11′L'), -22.9, 43.1833, 1e-3);
  });

  it('lê links do Google Maps, OpenStreetMap e geo:', () => {
    close(parseCoordinates('https://maps.google.com/?q=-23.5505,-46.6333'), -23.5505, -46.6333);
    close(parseCoordinates('https://www.google.com/maps/@-23.5505,-46.6333,15z'), -23.5505, -46.6333);
    close(
      parseCoordinates('https://www.google.com/maps/place/Pra%C3%A7a/@-23.55,-46.63,17z/data=!3m1!4b1!8m2!3d-23.5505!4d-46.6333'),
      -23.5505,
      -46.6333,
    );
    close(parseCoordinates('https://www.google.com/maps/search/-23.5505,+-46.6333?entry=tts'), -23.5505, -46.6333);
    close(parseCoordinates('geo:-23.5505,-46.6333?z=16'), -23.5505, -46.6333);
    close(parseCoordinates('https://www.openstreetmap.org/?mlat=-23.5505&mlon=-46.6333#map=17/-23.5/-46.6'), -23.5505, -46.6333);
    close(parseCoordinates('https://www.openstreetmap.org/#map=17/-23.5505/-46.6333'), -23.5505, -46.6333);
    expect(isShortMapLink('https://maps.app.goo.gl/AbC123')).toBe(true);
    expect(isShortMapLink('https://example.com/x')).toBe(false);
  });

  it('não confunde texto, CEP ou números soltos com coordenadas', () => {
    expect(parseCoordinates('Rua Augusta 1500')).toBeNull();
    expect(parseCoordinates('01310-300')).toBeNull();
    expect(parseCoordinates('1500')).toBeNull();
    expect(parseCoordinates('95, 200')).toBeNull();
    expect(parseCoordinates('https://example.com/pagina')).toBeNull();
  });

  it('classifica os resultados do Photon por tipo, com categoria em português', () => {
    expect(classifyPlace({ type: 'street', osm_key: 'highway', osm_value: 'primary', name: 'Avenida Paulista' })).toMatchObject({
      kind: 'street',
      category: 'Via principal',
    });
    expect(classifyPlace({ type: 'street', osm_key: 'highway', osm_value: 'residential', name: 'Rua A' }).category).toBe('Rua');
    expect(classifyPlace({ type: 'street', osm_key: 'highway', osm_value: 'motorway' }).category).toBe('Rodovia');
    expect(classifyPlace({ type: 'house', osm_key: 'place', osm_value: 'house', street: 'Rua Augusta' })).toMatchObject({
      kind: 'address',
      category: 'Endereço',
    });
    expect(classifyPlace({ type: 'other', osm_key: 'place', osm_value: 'postcode', name: '01310-300' })).toMatchObject({
      kind: 'postcode',
      category: 'CEP',
    });
    expect(classifyPlace({ type: 'district', osm_key: 'place', osm_value: 'suburb', name: 'Bela Vista' })).toMatchObject({
      kind: 'neighborhood',
      category: 'Bairro',
    });
    expect(classifyPlace({ type: 'city', osm_key: 'place', osm_value: 'municipality', name: 'Campinas' })).toMatchObject({
      kind: 'city',
      category: 'Município',
    });
    expect(classifyPlace({ type: 'city', osm_key: 'boundary', osm_value: 'administrative', name: 'X' })).toMatchObject({
      kind: 'city',
      category: 'Cidade',
    });
    expect(classifyPlace({ type: 'state', osm_key: 'place', osm_value: 'state', name: 'Paraná' }).kind).toBe('state');
    expect(classifyPlace({ type: 'country', osm_key: 'place', osm_value: 'country', name: 'Brasil' }).kind).toBe('country');
    expect(classifyPlace({ type: 'house', osm_key: 'amenity', osm_value: 'pharmacy', name: 'Drogasil' })).toMatchObject({
      kind: 'poi',
      category: 'Farmácia',
    });
    expect(classifyPlace({ type: 'house', osm_key: 'shop', osm_value: 'xyz', name: 'Loja X' }).category).toBe('Loja');
    expect(classifyPlace({ type: 'house', osm_key: 'building', osm_value: 'yes', name: 'Edifício Itália' })).toMatchObject({
      kind: 'poi',
      category: 'Edifício',
    });
    expect(classifyPlace({ type: 'house', osm_key: 'highway', osm_value: 'bus_stop', name: 'Ponto' })).toMatchObject({
      kind: 'poi',
      category: 'Ponto de ônibus',
    });
  });

  it('monta os filtros por tipo para o Photon', () => {
    expect(filterParams('all')).toBe('');
    expect(filterParams('address')).toBe('&layer=house&layer=street');
    expect(filterParams('region')).toBe('&layer=state&layer=country');
    expect(filterParams('locality')).toContain('&layer=city');
    expect(filterParams('poi')).toContain('&osm_tag=amenity');
    expect(filterParams('poi')).toContain('&osm_tag=shop');
  });

  it('acha lugares salvos sem acentos e sem diferenciar maiúsculas', () => {
    expect(matchesQuery('Praça da Sé, São Paulo', 'praca se')).toBe(true);
    expect(matchesQuery('Avenida Paulista', 'PAULISTA')).toBe(true);
    expect(matchesQuery('Avenida Paulista', 'augusta')).toBe(false);
    expect(matchesQuery('Avenida Paulista', '   ')).toBe(false);
  });
});

describe('mapa híbrido', () => {
  const base: StyleJson = {
    version: 8,
    sources: {
      openmaptiles: { type: 'vector', url: 'https://x/planet' },
      ne2_shaded: { type: 'raster', url: 'https://x/ne2' },
    },
    glyphs: 'https://x/fonts/{fontstack}/{range}.pbf',
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#f8f4f0' } },
      { id: 'natural_earth', type: 'raster', source: 'ne2_shaded' },
      { id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water' },
      { id: 'waterway_river', type: 'line', source: 'openmaptiles', 'source-layer': 'waterway' },
      { id: 'road_minor_casing', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation' },
      {
        id: 'road_minor',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        paint: { 'line-color': '#fff' },
      },
      {
        id: 'road_major',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        paint: { 'line-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0, 13, 1] },
      },
      { id: 'boundary_2', type: 'line', source: 'openmaptiles', 'source-layer': 'boundary' },
      { id: 'building-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building' },
      {
        id: 'label_city',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        layout: { 'text-field': '{name}', 'text-font': ['Noto Sans Regular'] },
        paint: { 'text-color': '#000', 'text-halo-color': '#fff' },
      },
      {
        id: 'highway-shield-non-us',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'transportation_name',
        layout: { 'text-field': '{ref}', 'icon-image': 'road_2' },
      },
      {
        id: 'road_one_way_arrow',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        layout: { 'icon-image': 'arrow' },
      },
    ],
  };
  const opts = { tiles: ['https://sat/{z}/{y}/{x}'], attribution: 'Esri' };

  it('coloca a foto de satélite embaixo das ruas e dos nomes', () => {
    const h = buildHybridStyle(base, opts);
    const ids = h.layers.map((l) => l.id);
    expect(ids.slice(0, 2)).toEqual(['hybrid-background', SATELLITE_LAYER_ID]);
    // áreas, relevo, rios, contornos e prédios 3D ficam por baixo da foto: saem
    for (const gone of ['background', 'natural_earth', 'water', 'waterway_river', 'road_minor_casing', 'building-3d']) {
      expect(ids).not.toContain(gone);
    }
    expect(ids).toEqual(
      expect.arrayContaining(['road_minor', 'road_major', 'boundary_2', 'label_city', 'highway-shield-non-us', 'road_one_way_arrow']),
    );
    expect(h.sources[SATELLITE_SOURCE_ID]).toMatchObject({ type: 'raster', tiles: opts.tiles, attribution: 'Esri' });
    expect(h.sources.openmaptiles).toBeDefined();
    expect(h.sources.ne2_shaded).toBeUndefined();
    expect(h.glyphs).toBe(base.glyphs);
  });

  it('deixa as ruas semitransparentes e os nomes brancos com contorno', () => {
    const h = buildHybridStyle(base, { ...opts, roadOpacity: 0.5 });
    const get = (id: string) => h.layers.find((l) => l.id === id)!;
    expect(get('road_minor').paint?.['line-opacity']).toBe(0.5);
    expect(get('road_minor').paint?.['line-color']).toBe('#fff');
    expect(get('road_major').paint?.['line-opacity']).toEqual(['interpolate', ['linear'], ['zoom'], 12, 0, 13, 0.5]);
    expect(get('label_city').paint).toMatchObject({ 'text-color': '#FFFFFF', 'text-halo-color': 'rgba(0, 0, 0, 0.8)' });
    // placas de rodovia e setas continuam como estão
    expect(get('highway-shield-non-us')).toBe(base.layers.find((l) => l.id === 'highway-shield-non-us'));
    expect(get('road_one_way_arrow')).toBe(base.layers.find((l) => l.id === 'road_one_way_arrow'));
  });

  it('funciona por cima do estilo offline (mapas baixados na versão anterior)', () => {
    const offline = buildOfflineStyle(base, {
      tilesUrl: 'file:///tiles/{z}/{x}/{y}.pbf',
      glyphsUrl: 'file:///fonts/{fontstack}/{range}.pbf',
      maxzoom: 14,
      attribution: 'OFM',
    });
    const h = buildHybridStyle(offline, opts);
    expect((h.sources.openmaptiles as { tiles: string[] }).tiles).toEqual(['file:///tiles/{z}/{x}/{y}.pbf']);
    expect(h.glyphs).toBe('file:///fonts/{fontstack}/{range}.pbf');
    expect(h.layers[1].id).toBe(SATELLITE_LAYER_ID);
  });

  it('multiplica opacidades em números, expressões e funções antigas', () => {
    expect(scaleOpacity(undefined, 0.6)).toBe(0.6);
    expect(scaleOpacity(0.9, 0.6)).toBe(0.54);
    expect(scaleOpacity(['step', ['zoom'], 1, 10, 0.5], 0.5)).toEqual(['step', ['zoom'], 0.5, 10, 0.25]);
    expect(scaleOpacity({ base: 1, stops: [[10, 1], [14, 0.5]] }, 0.5)).toEqual({ base: 1, stops: [[10, 0.5], [14, 0.25]] });
    expect(scaleOpacity(['get', 'x'], 0.5)).toEqual(['get', 'x']);
  });
});

describe('rotação do mapa na navegação', () => {
  // 200 m para o leste e depois 200 m para o norte (curva de 90° à esquerda).
  const start: LngLat = [-46.6333, -23.5505];
  const corner = destinationPoint(start, 90, 200);
  const coords: LngLat[] = [];
  for (let d = 0; d <= 200; d += 20) coords.push(destinationPoint(start, 90, d));
  for (let d = 20; d <= 200; d += 20) coords.push(destinationPoint(corner, 0, d));
  const route = prepareFromCoords(coords, []);

  it('segue a direção da rota e gira suavemente na curva', () => {
    expect(Math.abs(angleDiff(90, routeBearingAt(route, 100, 15)))).toBeLessThan(1);
    expect(Math.abs(angleDiff(0, routeBearingAt(route, 300, 15)))).toBeLessThan(1);
    // pouco antes da curva já começou a girar, mas ainda não terminou
    const before = routeBearingAt(route, 195, 15);
    expect(before).toBeGreaterThan(10);
    expect(before).toBeLessThan(85);
    // a rotação é contínua: sem saltos grandes a cada 2 m
    let prev = routeBearingAt(route, 170, 15);
    for (let a = 172; a <= 230; a += 2) {
      const b = routeBearingAt(route, a, 15);
      expect(Math.abs(angleDiff(prev, b))).toBeLessThan(15);
      prev = b;
    }
    // no fim da rota não quebra
    expect(Number.isFinite(routeBearingAt(route, route.total, 15))).toBe(true);
  });

  it('olha mais longe quanto maior a velocidade', () => {
    expect(lookAheadMeters(0)).toBe(12);
    expect(lookAheadMeters(10)).toBe(18);
    expect(lookAheadMeters(40)).toBe(45);
  });

  it('a seta e o mapa não tremem com pequenas variações do GPS', () => {
    const session = new NavigationSession(route, { offRouteMeters: 40 });
    const bearings: number[] = [];
    for (let d = 20; d <= 120; d += 10) {
      const p = destinationPoint(destinationPoint(start, 90, d), d % 20 === 0 ? 0 : 180, 1.5);
      bearings.push(session.update({ lon: p[0], lat: p[1], accuracy: 5, speed: 10, course: 90 }).displayBearing);
    }
    expect(new Set(bearings).size).toBe(1);
    expect(Math.abs(angleDiff(90, bearings[0]))).toBeLessThan(2);
  });

  // Manobras: saída (0 m), curva à esquerda na esquina (200 m) e chegada (400 m).
  const man = (type: number, shape: number): Maneuver => ({
    type,
    instruction: '',
    beginShapeIndex: shape,
    endShapeIndex: shape,
    length: 0,
    time: 10,
  });
  const routed = prepareFromCoords(coords, [man(1, 0), man(15, 10), man(4, coords.length - 1)]);
  const at = (d: number): LngLat => (d <= 200 ? destinationPoint(start, 90, d) : destinationPoint(corner, 0, d - 200));

  it('próximo ponto para cima: aponta para a próxima manobra e troca antes de chegar nela', () => {
    expect(nextPointAhead(routed, 100)?.along).toBeCloseTo(200, 0);
    // a menos de 30 m da esquina, o alvo passa a ser o ponto seguinte (a chegada)
    expect(nextPointAhead(routed, 200 - NEXT_POINT_MIN_M + 5)?.along).toBeCloseTo(400, 0);
    expect(nextPointAhead(routed, 390)).toBeNull();

    const session = new NavigationSession(routed, { offRouteMeters: 40 });
    const fix = (d: number) => {
      const p = at(d);
      return session.update({ lon: p[0], lat: p[1], accuracy: 5, speed: 10, course: d < 200 ? 90 : 0 });
    };
    const p1 = fix(100);
    expect(Math.abs(angleDiff(90, p1.nextPointBearing))).toBeLessThan(2);
    expect(p1.nextPointDistance).toBeGreaterThan(95);
    expect(p1.nextPointDistance).toBeLessThan(105);
    // 15 m antes da esquina: já aponta para a chegada (quase norte)
    const p2 = fix(185);
    expect(Math.abs(angleDiff(4, p2.nextPointBearing))).toBeLessThan(3);
    // ruído do GPS voltando 17 m não faz o mapa girar de volta
    const p3 = fix(168);
    expect(Math.abs(angleDiff(p2.nextPointBearing, p3.nextPointBearing))).toBeLessThan(6);
    // na reta final, aponta para a chegada (norte)
    expect(Math.abs(angleDiff(0, fix(300).nextPointBearing))).toBeLessThan(2);
  });

  it('fora da rota, o próximo ponto é o ponto de retorno', () => {
    const session = new NavigationSession(routed, { offRouteMeters: 30 });
    session.update({ lon: at(80)[0], lat: at(80)[1], accuracy: 5, speed: 10, course: 90 });
    // 150 m ao sul da rota, várias leituras seguidas
    let last = null as ReturnType<NavigationSession['update']> | null;
    for (let i = 0; i < 4; i++) {
      const p = destinationPoint(at(100), 180, 150);
      last = session.update({ lon: p[0], lat: p[1], accuracy: 5, speed: 5, course: 0 });
    }
    expect(last!.offRoute).toBe(true);
    // o ponto de retorno está ao norte
    expect(Math.abs(angleDiff(0, last!.nextPointBearing))).toBeLessThan(30);
  });
});
