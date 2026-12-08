import type { LngLat } from '../types';

/**
 * Codificação "encoded polyline" (Google), com precisão 6 por padrão,
 * que é o formato usado pelo Valhalla. Implementado com aritmética
 * (sem operadores bit a bit) para não estourar 32 bits.
 */
export function decodePolyline(encoded: string, precision = 6): LngLat[] {
  const factor = Math.pow(10, precision);
  const coords: LngLat[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;

  const next = (): number => {
    let result = 0;
    let multiplier = 1;
    let byte: number;
    do {
      if (index >= encoded.length) throw new Error('Polyline inválida');
      byte = encoded.charCodeAt(index++) - 63;
      result += (byte & 0x1f) * multiplier;
      multiplier *= 32;
    } while (byte >= 0x20);
    return result % 2 === 1 ? -(result + 1) / 2 : result / 2;
  };

  while (index < encoded.length) {
    lat += next();
    lon += next();
    coords.push([lon / factor, lat / factor]);
  }
  return coords;
}

function encodeSigned(value: number): string {
  let n = value < 0 ? -2 * value - 1 : 2 * value;
  let out = '';
  while (n >= 0x20) {
    out += String.fromCharCode((0x20 | n % 32) + 63);
    n = Math.floor(n / 32);
  }
  return out + String.fromCharCode(n + 63);
}

export function encodePolyline(coords: LngLat[], precision = 6): string {
  const factor = Math.pow(10, precision);
  let prevLat = 0;
  let prevLon = 0;
  let out = '';
  for (const [lon, lat] of coords) {
    const iLat = Math.round(lat * factor);
    const iLon = Math.round(lon * factor);
    out += encodeSigned(iLat - prevLat) + encodeSigned(iLon - prevLon);
    prevLat = iLat;
    prevLon = iLon;
  }
  return out;
}
