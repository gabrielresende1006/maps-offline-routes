/**
 * Funções puras para a busca de lugares:
 * - classifyPlace: tipo do resultado do Photon (rua, bairro, cidade, lugar...) e categoria em português;
 * - parseCoordinates: coordenadas digitadas ou coladas (decimal, graus/minutos/segundos, links de mapas);
 * - matchesQuery: busca sem acentos nos lugares já salvos.
 */

export type PlaceKind =
  | 'address'
  | 'postcode'
  | 'street'
  | 'neighborhood'
  | 'city'
  | 'region'
  | 'state'
  | 'country'
  | 'poi'
  | 'coords'
  | 'saved';

/** Filtros da busca (os botões acima dos resultados). */
export type PlaceFilter = 'all' | 'address' | 'locality' | 'poi' | 'region';

export const PLACE_FILTERS: { id: PlaceFilter; label: string }[] = [
  { id: 'all', label: 'Tudo' },
  { id: 'address', label: 'Ruas e endereços' },
  { id: 'locality', label: 'Bairros e cidades' },
  { id: 'poi', label: 'Lugares' },
  { id: 'region', label: 'Estados e países' },
];

/** Chaves do OpenStreetMap que identificam estabelecimentos e pontos de interesse. */
const POI_KEYS = [
  'amenity',
  'shop',
  'tourism',
  'leisure',
  'natural',
  'historic',
  'office',
  'craft',
  'healthcare',
  'railway',
  'aeroway',
  'public_transport',
  'sport',
  'emergency',
  'man_made',
  'club',
];

/** Parâmetros do Photon para cada filtro (`layer` = tipo; `osm_tag` = categoria). */
export function filterParams(filter: PlaceFilter): string {
  switch (filter) {
    case 'address':
      return '&layer=house&layer=street';
    case 'locality':
      return '&layer=locality&layer=district&layer=city&layer=county';
    case 'region':
      return '&layer=state&layer=country';
    case 'poi':
      return POI_KEYS.map((k) => `&osm_tag=${k}`).join('');
    default:
      return '';
  }
}

export const KIND_LABELS: Record<PlaceKind, string> = {
  address: 'Endereço',
  postcode: 'CEP',
  street: 'Rua',
  neighborhood: 'Bairro',
  city: 'Cidade',
  region: 'Região',
  state: 'Estado',
  country: 'País',
  poi: 'Lugar',
  coords: 'Coordenadas',
  saved: 'Salvo',
};

/** Nomes em português para os valores mais comuns do OpenStreetMap. */
const VALUE_LABELS: Record<string, string> = {
  // comida e bebida
  restaurant: 'Restaurante',
  fast_food: 'Lanchonete',
  cafe: 'Café',
  bar: 'Bar',
  pub: 'Bar',
  biergarten: 'Bar',
  ice_cream: 'Sorveteria',
  food_court: 'Praça de alimentação',
  // veículos
  fuel: 'Posto de combustível',
  charging_station: 'Eletroposto',
  parking: 'Estacionamento',
  car_wash: 'Lava-rápido',
  car_repair: 'Oficina',
  car: 'Concessionária',
  car_parts: 'Autopeças',
  tyres: 'Borracharia',
  motorcycle: 'Loja de motos',
  bicycle: 'Bicicletaria',
  bicycle_rental: 'Aluguel de bicicletas',
  // saúde
  hospital: 'Hospital',
  clinic: 'Clínica',
  doctors: 'Consultório',
  dentist: 'Dentista',
  pharmacy: 'Farmácia',
  chemist: 'Farmácia',
  veterinary: 'Veterinário',
  // educação e cultura
  school: 'Escola',
  kindergarten: 'Creche',
  college: 'Faculdade',
  university: 'Universidade',
  library: 'Biblioteca',
  museum: 'Museu',
  cinema: 'Cinema',
  theatre: 'Teatro',
  arts_centre: 'Centro cultural',
  community_centre: 'Centro comunitário',
  // serviços públicos e dinheiro
  bank: 'Banco',
  atm: 'Caixa eletrônico',
  bureau_de_change: 'Casa de câmbio',
  post_office: 'Correios',
  police: 'Polícia',
  fire_station: 'Bombeiros',
  townhall: 'Prefeitura',
  courthouse: 'Fórum',
  place_of_worship: 'Igreja / templo',
  toilets: 'Banheiro',
  drinking_water: 'Água potável',
  marketplace: 'Mercado',
  // lojas
  supermarket: 'Supermercado',
  convenience: 'Loja de conveniência',
  bakery: 'Padaria',
  butcher: 'Açougue',
  greengrocer: 'Hortifrúti',
  mall: 'Shopping',
  department_store: 'Loja de departamentos',
  clothes: 'Loja de roupas',
  shoes: 'Loja de calçados',
  hardware: 'Loja de ferragens',
  doityourself: 'Material de construção',
  electronics: 'Eletrônicos',
  mobile_phone: 'Celulares',
  furniture: 'Móveis',
  optician: 'Ótica',
  pet: 'Pet shop',
  books: 'Livraria',
  florist: 'Floricultura',
  kiosk: 'Banca',
  hairdresser: 'Cabeleireiro',
  beauty: 'Salão de beleza',
  // hospedagem e turismo
  hotel: 'Hotel',
  motel: 'Motel',
  hostel: 'Albergue',
  guest_house: 'Pousada',
  camp_site: 'Camping',
  attraction: 'Atração turística',
  viewpoint: 'Mirante',
  zoo: 'Zoológico',
  theme_park: 'Parque de diversões',
  information: 'Informações turísticas',
  // lazer e esporte
  park: 'Parque',
  garden: 'Jardim',
  playground: 'Parquinho',
  stadium: 'Estádio',
  sports_centre: 'Centro esportivo',
  pitch: 'Quadra / campo',
  swimming_pool: 'Piscina',
  fitness_centre: 'Academia',
  marina: 'Marina',
  // natureza
  beach: 'Praia',
  peak: 'Pico / morro',
  volcano: 'Vulcão',
  waterfall: 'Cachoeira',
  spring: 'Nascente',
  cave_entrance: 'Caverna',
  bay: 'Baía',
  water: 'Lago / represa',
  wood: 'Mata',
  // transporte
  bus_station: 'Rodoviária',
  bus_stop: 'Ponto de ônibus',
  station: 'Estação',
  halt: 'Estação',
  tram_stop: 'Parada de bonde',
  subway_entrance: 'Entrada do metrô',
  ferry_terminal: 'Terminal de balsas',
  taxi: 'Ponto de táxi',
  aerodrome: 'Aeroporto',
  helipad: 'Heliponto',
  terminal: 'Terminal',
  toll_booth: 'Pedágio',
  // lugares (place=*)
  square: 'Praça',
  farm: 'Fazenda',
  isolated_dwelling: 'Sítio',
  hamlet: 'Povoado',
  village: 'Vila',
  town: 'Cidade',
  city: 'Cidade',
  municipality: 'Município',
  suburb: 'Bairro',
  neighbourhood: 'Bairro',
  quarter: 'Bairro',
  borough: 'Distrito',
  district: 'Distrito',
  locality: 'Localidade',
  island: 'Ilha',
  region: 'Região',
  state: 'Estado',
  country: 'País',
};

/** Nome genérico pela chave, quando o valor não está na lista acima. */
const KEY_LABELS: Record<string, string> = {
  amenity: 'Serviço',
  shop: 'Loja',
  tourism: 'Turismo',
  leisure: 'Lazer',
  natural: 'Natureza',
  historic: 'Local histórico',
  office: 'Escritório',
  craft: 'Serviço',
  healthcare: 'Saúde',
  railway: 'Ferrovia',
  aeroway: 'Aeroporto',
  public_transport: 'Transporte público',
  sport: 'Esporte',
  emergency: 'Emergência',
  man_made: 'Construção',
  club: 'Clube',
  building: 'Edifício',
  landuse: 'Área',
  waterway: 'Rio / córrego',
};

const STREET_LABELS: Record<string, string> = {
  motorway: 'Rodovia',
  motorway_link: 'Rodovia',
  trunk: 'Rodovia',
  trunk_link: 'Rodovia',
  primary: 'Via principal',
  secondary: 'Via principal',
  pedestrian: 'Calçadão',
  footway: 'Caminho',
  path: 'Trilha',
  cycleway: 'Ciclovia',
  track: 'Estrada de terra',
};

/** Propriedades que o Photon devolve em cada resultado. */
export interface PhotonProperties {
  type?: string;
  osm_key?: string;
  osm_value?: string;
  name?: string;
  housenumber?: string;
  street?: string;
  [key: string]: unknown;
}

export interface PlaceClass {
  kind: PlaceKind;
  /** Categoria em português (ex.: "Farmácia", "Bairro", "Rodovia"). */
  category: string;
  /** Valor do OpenStreetMap (ex.: "pharmacy"), usado para o ícone. */
  osmValue?: string;
  osmKey?: string;
}

const PLACE_KIND: Record<string, PlaceKind> = {
  city: 'city',
  town: 'city',
  village: 'city',
  municipality: 'city',
  hamlet: 'neighborhood',
  suburb: 'neighborhood',
  neighbourhood: 'neighborhood',
  quarter: 'neighborhood',
  borough: 'neighborhood',
  locality: 'neighborhood',
  district: 'neighborhood',
  county: 'region',
  region: 'region',
  state: 'state',
  province: 'state',
  country: 'country',
};

const TYPE_KIND: Record<string, PlaceKind> = {
  street: 'street',
  locality: 'neighborhood',
  district: 'neighborhood',
  city: 'city',
  county: 'region',
  state: 'state',
  country: 'country',
};

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** Descobre o tipo e a categoria de um resultado do Photon. */
export function classifyPlace(p: PhotonProperties): PlaceClass {
  const key = str(p.osm_key);
  const value = str(p.osm_value);
  const type = str(p.type);
  const named = !!str(p.name);
  const label = (fallback: string) => (value && VALUE_LABELS[value]) || (key && KEY_LABELS[key]) || fallback;

  let kind: PlaceKind;
  if (key === 'place' && value && PLACE_KIND[value]) kind = PLACE_KIND[value];
  else if (key === 'place' && (value === 'house' || value === 'house_number')) kind = 'address';
  else if (key === 'place' && value === 'postcode') kind = 'postcode';
  else if (key === 'highway' && value !== 'bus_stop' && value !== 'toll_booth') kind = 'street';
  else if (key === 'boundary' && type && TYPE_KIND[type]) kind = TYPE_KIND[type];
  else if (key && POI_KEYS.includes(key)) kind = 'poi';
  else if (key === 'place') kind = type && TYPE_KIND[type] ? TYPE_KIND[type] : 'poi';
  else if (type && TYPE_KIND[type]) kind = TYPE_KIND[type];
  else if (named) kind = 'poi';
  else kind = 'address';

  let category: string;
  switch (kind) {
    case 'street':
      category = (value && STREET_LABELS[value]) || 'Rua';
      break;
    case 'address':
    case 'postcode':
      category = KIND_LABELS[kind];
      break;
    case 'poi':
      category = label(KIND_LABELS.poi);
      break;
    default:
      // place=* tem nome próprio (Vila, Município...); limites administrativos usam o tipo.
      category = key === 'place' ? label(KIND_LABELS[kind]) : KIND_LABELS[kind];
  }
  return { kind, category, osmKey: key, osmValue: value };
}

/** Zoom para mostrar um lugar de cada tipo (quando não há a área dele). */
export const KIND_ZOOM: Record<PlaceKind, number> = {
  address: 17.5,
  postcode: 16,
  poi: 17,
  coords: 16.5,
  saved: 16.5,
  street: 16,
  neighborhood: 14,
  city: 12,
  region: 9,
  state: 6.5,
  country: 4.5,
};

// ---------------------------------------------------------------------------
// Coordenadas digitadas ou coladas
// ---------------------------------------------------------------------------

export interface LatLon {
  lat: number;
  lon: number;
}

function valid(lat: number, lon: number): LatLon | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

const num = (s: string) => Number(s.replace(',', '.'));

/** Links de mapas (Google Maps, OpenStreetMap, geo:, Apple, Waze) com coordenadas. */
function fromLink(text: string): LatLon | null {
  let t = text;
  try {
    t = decodeURIComponent(text);
  } catch {
    // texto com % solto: usa como está
  }
  const D = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
  const patterns = [
    // Google Maps, ponto exato do lugar: ...!3d-23.55!4d-46.63
    new RegExp(String.raw`!3d${D}!4d${D}`),
    // geo:-23.55,-46.63
    new RegExp(String.raw`^geo:${D},${D}`, 'i'),
    // ?q=-23.55,-46.63  ?query=  ?ll=  ?daddr=  ?destination=  ?center=
    new RegExp(String.raw`[?&](?:q|query|ll|sll|center|daddr|saddr|destination|origin)=(?:loc:)?${D}\s*,\s*${D}`, 'i'),
    // OpenStreetMap: ?mlat=-23.55&mlon=-46.63  ou  #map=17/-23.55/-46.63
    new RegExp(String.raw`mlat=${D}&mlon=${D}`, 'i'),
    new RegExp(String.raw`#map=\d+(?:\.\d+)?/${D}/${D}`, 'i'),
    // Google Maps: /maps/search/-23.55,+-46.63  ou  /maps/place/-23.55,-46.63
    new RegExp(String.raw`/maps/(?:search|place|dir)/\+?${D},\s*\+?${D}`, 'i'),
    // Google Maps, posição da tela: /@-23.55,-46.63,15z
    new RegExp(String.raw`@${D},${D}`),
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (m) return valid(Number(m[1]), Number(m[2]));
  }
  return null;
}

/** Graus, minutos e segundos (os minutos e segundos são opcionais). */
const DMS =
  String.raw`(\d{1,3}(?:[.,]\d+)?)\s*[°º]?\s*` +
  String.raw`(?:(\d{1,2}(?:[.,]\d+)?)\s*['’′]?\s*)?` +
  String.raw`(?:(\d{1,2}(?:[.,]\d+)?)\s*(?:"|”|″|''|’’|′′)?)?`;
const HEMI = '([NSLOEW])';
const SEP = String.raw`\s*[,;]?\s*`;

const dmsValue = (deg: string, min?: string, sec?: string) =>
  num(deg) + (min ? num(min) / 60 : 0) + (sec ? num(sec) / 3600 : 0);

/** Junta dois valores com hemisfério (N/S e L/E/O/W), em qualquer ordem. */
function withHemispheres(a: number, ha: string, b: number, hb: string): LatLon | null {
  const isLat = (h: string) => h === 'N' || h === 'S';
  const A = { v: a, h: ha.toUpperCase() };
  const B = { v: b, h: hb.toUpperCase() };
  const [la, lo] = isLat(A.h) ? [A, B] : [B, A];
  if (!isLat(la.h) || isLat(lo.h)) return null;
  return valid(la.h === 'S' ? -la.v : la.v, lo.h === 'O' || lo.h === 'W' ? -lo.v : lo.v);
}

/**
 * "23°33'01.8\"S 46°38'02.2\"W", "23.5505 S, 46.6333 O", "S 23° 33.03' W 46° 38.04'",
 * "-23°33'01.8\", -46°38'02.2\"".
 */
function fromDms(text: string): LatLon | null {
  const t = text.trim();
  // letra depois do número: 23°33'S 46°38'W
  let m = t.match(new RegExp(String.raw`^${DMS}\s*${HEMI}${SEP}${DMS}\s*${HEMI}$`, 'i'));
  if (m) return withHemispheres(dmsValue(m[1], m[2], m[3]), m[4], dmsValue(m[5], m[6], m[7]), m[8]);
  // letra antes do número: S 23°33' W 46°38'
  m = t.match(new RegExp(String.raw`^${HEMI}\s*${DMS}${SEP}${HEMI}\s*${DMS}$`, 'i'));
  if (m) return withHemispheres(dmsValue(m[2], m[3], m[4]), m[1], dmsValue(m[6], m[7], m[8]), m[5]);
  // com sinal e símbolo de grau: -23°33'01.8", -46°38'02.2"
  if (/[°º]/.test(t)) {
    m = t.match(new RegExp(String.raw`^([-+]?)\s*${DMS}\s*(?:[,;]\s*|\s+)([-+]?)\s*${DMS}$`));
    if (m) {
      const lat = dmsValue(m[2], m[3], m[4]) * (m[1] === '-' ? -1 : 1);
      const lon = dmsValue(m[6], m[7], m[8]) * (m[5] === '-' ? -1 : 1);
      return valid(lat, lon);
    }
  }
  return null;
}

/** Link curto de mapa (precisa abrir o link para achar as coordenadas). */
export function isShortMapLink(input: string): boolean {
  return /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)\//i.test(input.trim());
}

/**
 * Reconhece coordenadas em vários formatos:
 * "-23.5505, -46.6333", "-23,5505; -46,6333", "23.5505 S 46.6333 W",
 * graus/minutos/segundos e links de mapas (Google Maps, OpenStreetMap, geo:).
 */
export function parseCoordinates(input: string): LatLon | null {
  const text = input.trim();
  if (!text) return null;
  if (/^(geo:|https?:\/\/|www\.|maps\.)/i.test(text)) return fromLink(text);
  // decimal: "-23.5505, -46.6333", "-23,5505; -46,6333", "-23.5505 -46.6333"
  const N = String.raw`([-+]?\d{1,3}(?:[.,]\d+)?)`;
  const dec = text.match(new RegExp(String.raw`^${N}\s*(?:[,;]\s*|\s+)${N}$`));
  if (dec) return valid(num(dec[1]), num(dec[2]));
  return fromDms(text);
}

export const coordLabel = (lat: number, lon: number) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;

// ---------------------------------------------------------------------------
// Busca local (lugares salvos), sem acentos e sem diferenciar maiúsculas
// ---------------------------------------------------------------------------

export function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Todas as palavras da busca aparecem no texto? */
export function matchesQuery(text: string, query: string): boolean {
  const words = normalizeText(query).split(' ').filter(Boolean);
  if (words.length === 0) return false;
  const hay = normalizeText(text);
  return words.every((w) => hay.includes(w));
}
