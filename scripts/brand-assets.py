#!/usr/bin/env python3
"""
Gera o ícone, a splash nativa e as imagens da animação de abertura do MapsOffline.

Uso (na raiz do projeto):
    python scripts/brand-assets.py

Requer Python 3.10+ com Pillow e numpy (pip install pillow numpy).

Conceito: um mapa de papel dobrado em três (funciona sem internet), com uma rota
em S saindo de um ponto de partida e terminando num pino de chegada, sobre um
degradê azul → verde com curvas de nível.

Arquivos gerados:
    assets/icon.png                           ícone geral / iOS (1024 px, opaco)
    assets/android-icon-foreground.png        ícone adaptativo Android (frente)
    assets/android-icon-background.png        ícone adaptativo Android (fundo)
    assets/android-icon-monochrome.png        ícone temático Android 13+
    assets/favicon.png                        web
    assets/splash-icon.png                    logo da splash nativa (só o mapa)
    assets/images/splash/route(@2x,@3x).png   rota "desenhada" na animação
    assets/images/splash/pin(@2x,@3x).png     pino de chegada
    assets/images/splash/contours.png         curvas de nível do fundo da splash
    assets/images/splash/glow.png             brilho radial atrás do logo
    src/components/splash/geometry.ts         coordenadas usadas pela animação

Todas as medidas do logo estão em "unidades" de uma caixa de 1000 × 1000. A splash
nativa mostra essa caixa com 192 dp (imageWidth no app.json), e a animação em
React Native posiciona rota, seta e pino com as mesmas unidades.
"""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
SPLASH_DIR = ASSETS / "images" / "splash"
GEOMETRY_TS = ROOT / "src" / "components" / "splash" / "geometry.ts"

# ---------------------------------------------------------------- paleta
BLUE = (26, 115, 232)  # #1A73E8 (colors.primary)
BLUE_DARK = (11, 78, 162)  # #0B4EA2 (colors.routeCasing)
TEAL_GREEN = (14, 159, 110)  # #0E9F6E (fim do degradê)
PIN_TOP = (244, 110, 94)
PIN_BOTTOM = (197, 34, 31)
SHADOW = (6, 28, 72)
PAPER = (255, 255, 255)
STREET = (226, 231, 239)
PARK = (206, 236, 214)
WATER = (205, 225, 252)

# ---------------------------------------------------------------- geometria
UNIT = 3.0  # px por unidade na resolução de trabalho (supersampling)
BOX = 1000.0
WORK = int(BOX * UNIT)

FOLDS = (170.0, 390.0, 610.0, 830.0)  # x das bordas/dobras do mapa
TOPS = (262.0, 217.0, 262.0, 217.0)  # y da borda de cima em cada dobra
MAP_H = 510.0
T_FLAT = sum(TOPS) / len(TOPS)
SHADE = ((1.0, 1.0, 1.0), (0.87, 0.9, 0.955), (0.985, 0.99, 1.0))  # luz em cada painel

ROUTE_CTRL = (
    (255.0, T_FLAT + 383.0),
    (470.0, T_FLAT + 413.0),
    (520.0, T_FLAT + 113.0),
    (735.0, T_FLAT + 133.0),
)
ROUTE_W, ROUTE_CASING = 42.0, 62.0
START_R, START_HOLE = 40.0, 26.0
PIN_R, PIN_L, PIN_HOLE = 80.0, 150.0, 30.0
# Canvas do pin.png (unidades): 250 × 312,5 = 48 × 60 dp na splash.
PIN_CANVAS = (250.0, 312.5)
PIN_TIP = (125.0, 272.5)

# Ícone adaptativo: tudo que importa fica no círculo seguro de 66/108 dp.
ADAPTIVE_SAFE_RADIUS = 33.0 / 108.0


def px(v: float) -> float:
    return v * UNIT


# ---------------------------------------------------------------- dobra
def fold_at(x: float) -> tuple[float, float]:
    """Deslocamento vertical da dobra em x e a inclinação do painel."""
    for i in range(3):
        x0, x1 = FOLDS[i], FOLDS[i + 1]
        if x <= x1 or i == 2:
            slope = (TOPS[i + 1] - TOPS[i]) / (x1 - x0)
            return TOPS[i] + slope * (x - x0) - T_FLAT, slope
    raise AssertionError


def warp_point(x: float, y: float) -> tuple[float, float]:
    return x, y + fold_at(x)[0]


def panel_columns(i: int) -> tuple[int, int]:
    c0 = 0 if i == 0 else round(px(FOLDS[i]))
    c1 = WORK if i == 2 else round(px(FOLDS[i + 1]))
    return c0, c1


def warp(img: Image.Image) -> Image.Image:
    """Dobra uma camada desenhada "plana": cisalhamento vertical por painel."""
    src = img.convert("RGBa")
    out = Image.new("RGBa", img.size, (0, 0, 0, 0))
    for i in range(3):
        x0, x1 = FOLDS[i], FOLDS[i + 1]
        slope = (TOPS[i + 1] - TOPS[i]) / (x1 - x0)
        intercept = TOPS[i] - slope * x0 - T_FLAT  # deslocamento(x) = slope·x + intercept
        moved = src.transform(
            img.size,
            Image.Transform.AFFINE,
            (1, 0, 0, -slope, 1, -px(intercept)),
            resample=Image.Resampling.BICUBIC,
        )
        c0, c1 = panel_columns(i)
        out.paste(moved.crop((c0, 0, c1, WORK)), (c0, 0))
    return out.convert("RGBA")


def shade(img: Image.Image) -> Image.Image:
    arr = np.asarray(img).astype(np.float32)
    for i in range(3):
        c0, c1 = panel_columns(i)
        arr[:, c0:c1, :3] *= np.array(SHADE[i], dtype=np.float32)
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")


# ---------------------------------------------------------------- rota
def bezier(t: float) -> tuple[float, float, float, float]:
    (x0, y0), (x1, y1), (x2, y2), (x3, y3) = ROUTE_CTRL
    m = 1 - t
    x = m**3 * x0 + 3 * m * m * t * x1 + 3 * m * t * t * x2 + t**3 * x3
    y = m**3 * y0 + 3 * m * m * t * y1 + 3 * m * t * t * y2 + t**3 * y3
    dx = 3 * m * m * (x1 - x0) + 6 * m * t * (x2 - x1) + 3 * t * t * (x3 - x2)
    dy = 3 * m * m * (y1 - y0) + 6 * m * t * (y2 - y1) + 3 * t * t * (y3 - y2)
    return x, y, dx, dy


def bezier_t_at_x(x: float) -> float:
    lo, hi = 0.0, 1.0  # a rota é monotônica em x
    for _ in range(60):
        mid = (lo + hi) / 2
        if bezier(mid)[0] < x:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def route_start() -> tuple[float, float]:
    return warp_point(*ROUTE_CTRL[0])


def route_end() -> tuple[float, float]:
    return warp_point(*ROUTE_CTRL[3])


def thick_polyline(draw: ImageDraw.ImageDraw, pts, width: float, fill) -> None:
    """Traço grosso com pontas e junções redondas: "carimba" discos a cada ~1 px.

    (ImageDraw.line com muitos segmentos curtos e largos deixa frestas.)
    """
    pp = [(px(x), px(y)) for x, y in pts]
    r = px(width) / 2
    stamps = [pp[0]]
    for (x0, y0), (x1, y1) in zip(pp, pp[1:]):
        steps = max(1, math.ceil(math.hypot(x1 - x0, y1 - y0)))
        stamps.extend((x0 + (x1 - x0) * k / steps, y0 + (y1 - y0) * k / steps) for k in range(1, steps + 1))
    for x, y in stamps:
        draw.ellipse([x - r, y - r, x + r, y + r], fill=fill)


def disk(draw: ImageDraw.ImageDraw, cx: float, cy: float, r: float, fill) -> None:
    draw.ellipse([px(cx - r), px(cy - r), px(cx + r), px(cy + r)], fill=fill)


# ---------------------------------------------------------------- camadas
def blank() -> Image.Image:
    return Image.new("RGBA", (WORK, WORK), (0, 0, 0, 0))


def clip_alpha(layer: Image.Image, mask: Image.Image) -> Image.Image:
    a = np.minimum(np.asarray(layer.getchannel("A")), np.asarray(mask))
    out = layer.copy()
    out.putalpha(Image.fromarray(a))
    return out


def map_layer() -> Image.Image:
    """Mapa de papel plano (com ruas, parque e rio), depois dobrado e sombreado."""
    paper = blank()
    d = ImageDraw.Draw(paper)
    box = [px(FOLDS[0]), px(T_FLAT), px(FOLDS[3]), px(T_FLAT + MAP_H)]
    d.rounded_rectangle(box, radius=round(px(16)), fill=PAPER + (255,))
    paper_mask = paper.getchannel("A")

    feats = blank()
    f = ImageDraw.Draw(feats)
    top, left, right, bottom = T_FLAT, FOLDS[0], FOLDS[3], T_FLAT + MAP_H
    # rio cruzando o canto inferior direito
    river = []
    for i in range(41):
        t = i / 40
        x = (1 - t) ** 2 * 548 + 2 * (1 - t) * t * 700 + t * t * (right + 30)
        y = (1 - t) ** 2 * (bottom + 30) + 2 * (1 - t) * t * (top + 470) + t * t * (top + 372)
        river.append((x, y))
    thick_polyline(f, river, 30, WATER + (255,))
    # parque no quarteirão de cima à esquerda
    f.rounded_rectangle([px(188), px(top + 18), px(284), px(top + 122)], radius=round(px(14)), fill=PARK + (255,))
    # ruas
    for y in (top + 140, top + 300):
        f.line([(px(left), px(y)), (px(right), px(y))], fill=STREET + (255,), width=round(px(9)))
    for x in (300, 700):
        f.line([(px(x), px(top)), (px(x), px(bottom))], fill=STREET + (255,), width=round(px(9)))
    paper.alpha_composite(clip_alpha(feats, paper_mask))
    return shade(warp(paper))


def route_layer() -> Image.Image:
    layer = blank()
    d = ImageDraw.Draw(layer)
    pts = [bezier(i / 400)[:2] for i in range(401)]
    thick_polyline(d, pts, ROUTE_CASING, BLUE_DARK + (255,))
    thick_polyline(d, pts, ROUTE_W, BLUE + (255,))
    return shade(warp(layer))


def start_layer() -> Image.Image:
    layer = blank()
    d = ImageDraw.Draw(layer)
    sx, sy = route_start()
    disk(d, sx, sy, START_R, BLUE_DARK + (255,))
    disk(d, sx, sy, START_HOLE, PAPER + (255,))
    return layer


def soft_shadow(alpha: Image.Image, dx: float, dy: float, blur: float, opacity: float) -> Image.Image:
    """Sombra suave a partir de um canal alfa (calculada em 1/4 da resolução)."""
    q = 4
    small = alpha.resize((alpha.width // q, alpha.height // q), Image.Resampling.BOX)
    shifted = Image.new("L", small.size, 0)
    shifted.paste(small, (round(px(dx) / q), round(px(dy) / q)))
    blurred = shifted.filter(ImageFilter.GaussianBlur(px(blur) / q))
    big = blurred.resize(alpha.size, Image.Resampling.BICUBIC)
    a = (np.asarray(big).astype(np.float32) * opacity).astype(np.uint8)
    out = Image.new("RGBA", alpha.size, SHADOW + (0,))
    out.putalpha(Image.fromarray(a))
    return out


def pin_layer(size_units: tuple[float, float], tip: tuple[float, float], shadow: bool = True) -> Image.Image:
    w, h = round(px(size_units[0])), round(px(size_units[1]))
    (cx, cy), t1, t2 = teardrop(tip)
    mask = Image.new("L", (w, h), 0)
    md = ImageDraw.Draw(mask)
    disk(md, cx, cy, PIN_R, 255)
    md.polygon([(px(x), px(y)) for x, y in (t1, tip, t2)], fill=255)
    # degradê diagonal (luz vindo de cima/esquerda)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    span = px(PIN_R + PIN_L)
    t = np.clip(((yy - px(cy - PIN_R)) * 0.85 + (xx - px(cx - PIN_R)) * 0.35) / span, 0, 1)[..., None]
    rgb = (1 - t) * np.array(PIN_TOP, np.float32) + t * np.array(PIN_BOTTOM, np.float32)
    body = Image.fromarray(rgb.astype(np.uint8), "RGB").convert("RGBA")
    body.putalpha(mask)
    hd = ImageDraw.Draw(body)
    hd.ellipse(
        [px(cx - PIN_HOLE), px(cy - PIN_HOLE), px(cx + PIN_HOLE), px(cy + PIN_HOLE)],
        fill=PAPER + (255,),
    )
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    if shadow:
        out.alpha_composite(soft_shadow(mask, 9, 12, 11, 0.38))
    out.alpha_composite(body)
    return out


def circle_mask(size: int, radius_frac: float, feather_px: float) -> np.ndarray:
    c = (size - 1) / 2
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    r = np.hypot(xx - c, yy - c)
    return np.clip((radius_frac * size - r) / feather_px + 0.5, 0, 1)


# ---------------------------------------------------------------- fundo
def contour_alpha(w: int, h: int, bumps, levels: float, half_width: float, tilt=(0.0, 0.0)) -> np.ndarray:
    """Curvas de nível anti-serrilhadas de um relevo feito de "morros" gaussianos."""
    s = float(max(w, h))
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    u, v = xx / s, yy / s
    f = tilt[0] * u + tilt[1] * v
    for cx, cy, sig, amp in bumps:
        f = f + amp * np.exp(-((u - cx) ** 2 + (v - cy) ** 2) / (2 * sig * sig))
    n = f * levels
    gy, gx = np.gradient(n)
    dist = np.abs(n - np.round(n)) / (np.hypot(gx, gy) + 1e-9)
    return np.clip(half_width + 0.5 - dist, 0, 1)


ICON_BUMPS = (
    (0.16, 0.2, 0.24, 1.0),
    (0.9, 0.84, 0.28, 0.95),
    (0.96, 0.06, 0.2, -0.6),
    (0.08, 0.98, 0.2, -0.5),
    (0.52, 0.52, 0.36, 0.35),
)


def background(size: int) -> Image.Image:
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / (size - 1)
    t = np.clip((xx * 0.55 + yy * 0.45), 0, 1)
    t = t * t * (3 - 2 * t)  # suaviza o meio do degradê
    rgb = (1 - t)[..., None] * np.array(BLUE, np.float32) + t[..., None] * np.array(TEAL_GREEN, np.float32)
    glow = np.clip(1 - np.hypot(xx - 0.2, yy - 0.12) / 0.95, 0, 1) ** 2 * 0.16
    rgb = rgb + (255 - rgb) * glow[..., None]
    lines = contour_alpha(size, size, ICON_BUMPS, 6.5, size / 1024 * 1.25, tilt=(0.25, 0.1)) * 0.14
    rgb = rgb + (255 - rgb) * lines[..., None]
    return Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), "RGB").convert("RGBA")


SPLASH_BUMPS = (
    (0.10, 0.16, 0.20, 1.0),
    (0.50, 0.86, 0.24, 0.9),
    (0.48, 0.22, 0.12, -0.6),
    (0.06, 0.70, 0.15, -0.55),
    (0.30, 0.50, 0.30, 0.3),
)


def splash_glow(size: int = 256, peak: float = 0.24) -> Image.Image:
    """Brilho radial suave para trás do logo (a animação controla a opacidade)."""
    c = (size - 1) / 2
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    r = np.clip(np.hypot(xx - c, yy - c) / c, 0, 1)
    a = (1 - r) ** 2 * (1 + 2 * r) * peak  # suave até zerar na borda
    out = Image.new("RGBA", (size, size), (255, 255, 255, 0))
    out.putalpha(Image.fromarray((a * 255).astype(np.uint8)))
    return out


def splash_contours(w: int = 720, h: int = 1280) -> Image.Image:
    a = contour_alpha(w, h, SPLASH_BUMPS, 9.0, 1.0, tilt=(0.2, 0.15))
    # abre um respiro ao redor do logo, no centro da tela
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    r = np.hypot(xx - w / 2, (yy - h / 2) * 0.8) / w
    a = a * np.clip((r - 0.2) / 0.22, 0, 1) * 0.16
    out = Image.new("RGBA", (w, h), (255, 255, 255, 0))
    out.putalpha(Image.fromarray((a * 255).astype(np.uint8)))
    return out


# ---------------------------------------------------------------- utilidades
def downsample(img: Image.Image, size: tuple[int, int]) -> Image.Image:
    return img.convert("RGBa").resize(size, Image.Resampling.LANCZOS).convert("RGBA")


def solid_bbox(img: Image.Image, threshold: int = 128) -> tuple[float, float, float]:
    """Centro (x, y) e raio máximo dos pixels "sólidos" de uma camada."""
    a = np.asarray(img.getchannel("A"))
    ys, xs = np.nonzero(a > threshold)
    cx, cy = (xs.min() + xs.max()) / 2, (ys.min() + ys.max()) / 2
    radius = float(np.sqrt((xs - cx) ** 2 + (ys - cy) ** 2).max())
    return cx, cy, radius


def place(layer: Image.Image, canvas: int, center: tuple[float, float], scale: float) -> Image.Image:
    """Redimensiona a camada de trabalho e centraliza `center` no canvas."""
    side = round(layer.width * scale)
    small = downsample(layer, (side, side))
    out = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    ox = round(canvas / 2 - center[0] * scale)
    oy = round(canvas / 2 - center[1] * scale)
    sx0, sy0 = max(0, -ox), max(0, -oy)
    sx1, sy1 = min(side, canvas - ox), min(side, canvas - oy)
    if sx1 > sx0 and sy1 > sy0:
        out.alpha_composite(small.crop((sx0, sy0, sx1, sy1)), (ox + sx0, oy + sy0))
    return out


def save(img: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True)
    print(f"  {path.relative_to(ROOT)}  {img.width}×{img.height}  {path.stat().st_size // 1024} KB")


def teardrop(tip: tuple[float, float]):
    """Centro da cabeça do pino e os pontos de tangência (unidades)."""
    tx, ty = tip
    cx, cy = tx, ty - PIN_L
    th = math.acos(PIN_R / PIN_L)
    t1 = (cx + PIN_R * math.sin(th), cy + PIN_R * math.cos(th))
    t2 = (cx - PIN_R * math.sin(th), cy + PIN_R * math.cos(th))
    return (cx, cy), t1, t2


def mask_layer(draw_fn) -> np.ndarray:
    m = Image.new("L", (WORK, WORK), 0)
    draw_fn(ImageDraw.Draw(m))
    return np.asarray(m).astype(np.float32) / 255


def monochrome(map_l: Image.Image, route_l: Image.Image, pin_l: Image.Image) -> Image.Image:
    """Silhueta branca: mapa (painel do meio mais claro), rota e pino recortados."""
    a = np.asarray(map_l.getchannel("A")).astype(np.float32) / 255
    c0, c1 = panel_columns(1)
    a[:, c0:c1] *= 0.6
    # rota vira um "canal" vazado; o início vira um ponto dentro de um anel vazado
    a = np.minimum(a, 1 - np.asarray(route_l.getchannel("A")).astype(np.float32) / 255)
    sx, sy = route_start()
    a = np.minimum(a, 1 - mask_layer(lambda d: disk(d, sx, sy, START_R + 6, 255)))
    a = np.maximum(a, mask_layer(lambda d: disk(d, sx, sy, 18, 255)))
    # pino sólido, separado do mapa por uma folga, com o furo no meio
    gap = 14.0
    ex, ey = route_end()
    (cx, cy), t1, t2 = teardrop((ex, ey))

    def pin_gap(d: ImageDraw.ImageDraw) -> None:
        disk(d, cx, cy, PIN_R + gap, 255)
        d.polygon([(px(x), px(y)) for x, y in (t1, (ex, ey), t2)], fill=255)
        thick_polyline(d, [t1, (ex, ey), t2], 2 * gap, 255)

    a = np.minimum(a, 1 - mask_layer(pin_gap))
    a = np.maximum(a, np.asarray(pin_l.getchannel("A")).astype(np.float32) / 255)
    a = np.minimum(a, 1 - mask_layer(lambda d: disk(d, cx, cy, PIN_HOLE, 255)))
    out = Image.new("RGBA", (WORK, WORK), (255, 255, 255, 0))
    out.putalpha(Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)))
    return out


# ---------------------------------------------------------------- geometria TS
def write_geometry(wipe_from: float, wipe_to: float, map_bottom: float) -> None:
    sx, sy = route_start()
    ex, ey = route_end()
    n = 32
    ts, xs, ys, angles = [], [], [], []
    for i in range(n + 1):
        p = i / n
        # A seta vai do início ao fim enquanto o recorte vai de wipe_from a wipe_to:
        # a frente do recorte fica sempre escondida sob a seta.
        x = sx + p * (ex - sx)
        bt = bezier_t_at_x(x)
        bx, by, dx, dy = bezier(bt)
        off, slope = fold_at(bx)
        wy = by + off
        wdy = dy + slope * dx
        ts.append(p)
        xs.append(bx)
        ys.append(wy)
        angles.append(math.degrees(math.atan2(dx, -wdy)))

    # suaviza o rumo nas dobras do papel (a posição continua exata)
    for _ in range(2):
        angles = [angles[0]] + [
            (angles[i - 1] + 2 * angles[i] + angles[i + 1]) / 4 for i in range(1, n)
        ] + [angles[-1]]

    def num(v: float, digits: int = 2) -> str:
        return f"{v:.{digits}f}".rstrip("0").rstrip(".")

    def fmt(values: list[float], digits: int = 2) -> str:
        return "[" + ", ".join(num(v, digits) for v in values) + "]"

    pw, ph = PIN_CANVAS
    tx, ty = PIN_TIP
    text = f"""// Gerado por scripts/brand-assets.py — não edite à mão.
// Coordenadas em unidades do logo da splash (caixa de {BOX:.0f} × {BOX:.0f}).

export const LOGO_UNITS = {BOX:.0f};

/** Rota em S: início, fim e faixa horizontal revelada pela animação. */
export const ROUTE = {{
  start: {{ x: {num(sx)}, y: {num(sy)} }},
  end: {{ x: {num(ex)}, y: {num(ey)} }},
  wipeFrom: {num(wipe_from)},
  wipeTo: {num(wipe_to)},
}};

/** Quadros-chave da seta que "dirige" a rota (progresso 0–1 → posição e rumo em graus). */
export const ARROW: {{ t: number[]; x: number[]; y: number[]; angle: number[] }} = {{
  t: {fmt(ts, 4)},
  x: {fmt(xs)},
  y: {fmt(ys)},
  angle: {fmt(angles)},
}};

/** Marcador de partida: raio externo e raio do miolo branco. */
export const START_MARKER = {{ r: {START_R:g}, hole: {START_HOLE:g} }};

/** Caixa do pin.png e posição da ponta dentro dela. */
export const PIN = {{ width: {pw:g}, height: {ph:g}, tipX: {tx:g}, tipY: {ty:g} }};

/** Ponto mais baixo do mapa (para posicionar o texto da splash). */
export const MAP_BOTTOM = {num(map_bottom)};
"""
    GEOMETRY_TS.parent.mkdir(parents=True, exist_ok=True)
    GEOMETRY_TS.write_text(text, encoding="utf-8")
    print(f"  {GEOMETRY_TS.relative_to(ROOT)}")


# ---------------------------------------------------------------- principal
def main() -> None:
    print("Desenhando camadas…")
    map_l = map_layer()
    map_shadow = soft_shadow(map_l.getchannel("A"), 0, 20, 24, 0.34)
    route_l = route_layer()
    start_l = start_layer()
    ex, ey = route_end()
    pin_full = pin_layer((BOX, BOX), (ex, ey))
    pin_plain = pin_layer((BOX, BOX), (ex, ey), shadow=False)

    composition = blank()
    for layer in (map_shadow, map_l, route_l, start_l, pin_full):
        composition.alpha_composite(layer)
    cx, cy, radius = solid_bbox(composition)

    print("Ícones:")
    # iOS / geral: degradê + composição ocupando ~80% do quadro
    icon = background(1024)
    scale = 0.8 * 1024 / (2 * radius)
    icon.alpha_composite(place(composition, 1024, (cx, cy), scale))
    save(icon.convert("RGB"), ASSETS / "icon.png")

    # Android adaptativo: composição dentro do círculo seguro (66 dp de 108 dp)
    a_scale = ADAPTIVE_SAFE_RADIUS * 1024 / radius
    save(place(composition, 1024, (cx, cy), a_scale), ASSETS / "android-icon-foreground.png")
    save(background(1024), ASSETS / "android-icon-background.png")
    mono = monochrome(map_l, route_l, pin_plain)
    save(place(mono, 1024, (cx, cy), a_scale), ASSETS / "android-icon-monochrome.png")

    # favicon: ícone com cantos arredondados
    fav = icon.copy()
    rmask = Image.new("L", fav.size, 0)
    ImageDraw.Draw(rmask).rounded_rectangle([0, 0, 1023, 1023], radius=225, fill=255)
    fav.putalpha(rmask)
    save(downsample(fav, (48, 48)), ASSETS / "favicon.png")

    print("Splash:")
    # Logo da splash nativa: só o mapa (a rota e o pino entram na animação).
    # Recortado no círculo inscrito: o Android 12+ mascara o ícone da splash num círculo.
    native = blank()
    native.alpha_composite(map_shadow)
    native.alpha_composite(map_l)
    native = downsample(native, (1024, 1024))
    na = np.asarray(native).astype(np.float32)
    na[..., 3] *= circle_mask(1024, 0.497, 1.5)
    save(Image.fromarray(na.astype(np.uint8), "RGBA"), ASSETS / "splash-icon.png")

    pin_img = pin_layer(PIN_CANVAS, PIN_TIP)
    for suffix, mult in (("", 1), ("@2x", 2), ("@3x", 3)):
        side = 192 * mult
        save(downsample(route_l, (side, side)), SPLASH_DIR / f"route{suffix}.png")
        save(downsample(pin_img, (48 * mult, 60 * mult)), SPLASH_DIR / f"pin{suffix}.png")
    save(splash_contours(), SPLASH_DIR / "contours.png")
    save(splash_glow(), SPLASH_DIR / "glow.png")

    sx, _ = route_start()
    margin = ROUTE_CASING / 2 + 4
    map_bottom = max(TOPS) + MAP_H
    write_geometry(sx - margin, ex + margin, map_bottom)
    print("Pronto.")


if __name__ == "__main__":
    main()
