// Gerado por scripts/brand-assets.py — não edite à mão.
// Coordenadas em unidades do logo da splash (caixa de 1000 × 1000).

export const LOGO_UNITS = 1000;

/** Rota em S: início, fim e faixa horizontal revelada pela animação. */
export const ROUTE = {
  start: { x: 255, y: 627.61 },
  end: { x: 735, y: 369.43 },
  wipeFrom: 220,
  wipeTo: 770,
};

/** Quadros-chave da seta que "dirige" a rota (progresso 0–1 → posição e rumo em graus). */
export const ARROW: { t: number[]; x: number[]; y: number[]; angle: number[] } = {
  t: [0, 0.0312, 0.0625, 0.0938, 0.125, 0.1562, 0.1875, 0.2188, 0.25, 0.2812, 0.3125, 0.3438, 0.375, 0.4062, 0.4375, 0.4688, 0.5, 0.5312, 0.5625, 0.5938, 0.625, 0.6562, 0.6875, 0.7188, 0.75, 0.7812, 0.8125, 0.8438, 0.875, 0.9062, 0.9375, 0.9688, 1],
  x: [255, 270, 285, 300, 315, 330, 345, 360, 375, 390, 405, 420, 435, 450, 465, 480, 495, 510, 525, 540, 555, 570, 585, 600, 615, 630, 645, 660, 675, 690, 705, 720, 735],
  y: [627.61, 626.13, 623.59, 619.92, 615.07, 608.97, 601.56, 592.8, 582.64, 571.07, 564.24, 556.07, 546.66, 536.14, 524.72, 512.65, 500.23, 487.76, 475.57, 463.94, 453.14, 443.37, 434.79, 427.49, 419.51, 408.79, 399.44, 391.42, 384.68, 379.17, 374.83, 371.61, 369.43],
  angle: [86.28, 82.33, 78.29, 74.16, 69.99, 65.83, 61.78, 57.89, 55.22, 55.73, 58.25, 58.79, 56.64, 54.07, 52.19, 51.02, 50.56, 50.82, 51.79, 53.46, 55.8, 58.78, 61.21, 60.7, 58.02, 57.39, 60.03, 63.88, 67.85, 71.86, 75.85, 79.77, 83.64],
};

/** Marcador de partida: raio externo e raio do miolo branco. */
export const START_MARKER = { r: 40, hole: 26 };

/** Caixa do pin.png e posição da ponta dentro dela. */
export const PIN = { width: 250, height: 312.5, tipX: 125, tipY: 272.5 };

/** Ponto mais baixo do mapa (para posicionar o texto da splash). */
export const MAP_BOTTOM = 772;
