import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, Pressable, StyleSheet, Text } from 'react-native';

import { ARROW, LOGO_UNITS, MAP_BOTTOM, PIN, ROUTE, START_MARKER } from './geometry';

/**
 * Abertura animada.
 *
 * Começa idêntica à splash nativa (mesma cor e o mesmo mapa, no mesmo tamanho e
 * posição) e só então esconde a nativa — a troca é invisível. Depois a rota é
 * "desenhada" por uma seta de navegação, o pino cai no destino, o nome aparece e
 * tudo some revelando o app. Toque pula a animação; com "reduzir movimento" ativo
 * no sistema, só há esmaecimentos.
 *
 * Imagens e coordenadas vêm de scripts/brand-assets.py.
 */

/** Precisam bater com o plugin expo-splash-screen no app.json (imageWidth e backgroundColor). */
export const SPLASH_IMAGE_WIDTH = 192;
export const SPLASH_BACKGROUND = '#1A73E8';

const S = SPLASH_IMAGE_WIDTH;
const K = S / LOGO_UNITS; // unidades do logo → dp
const ARROW_SIZE = 34;
const RIPPLE_SIZE = 36;
const PIN_DROP = 70;
const FAILSAFE_MS = 6000;

const IMAGES = {
  map: require('../../../assets/splash-icon.png'),
  route: require('../../../assets/images/splash/route.png'),
  pin: require('../../../assets/images/splash/pin.png'),
  glow: require('../../../assets/images/splash/glow.png'),
  contours: require('../../../assets/images/splash/contours.png'),
  arrow: require('../../../assets/images/puck.png'),
};

// Consultado cedo (e com prazo) para não atrasar o início da animação.
const reduceMotion: Promise<boolean> = Promise.race([
  AccessibilityInfo.isReduceMotionEnabled().catch(() => false),
  new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 400)),
]);

function createAnimation() {
  const v = {
    backdrop: new Animated.Value(0),
    start: new Animated.Value(0),
    route: new Animated.Value(0),
    arrow: new Animated.Value(0),
    text: new Animated.Value(0),
    pin: new Animated.Value(0),
    ripple: new Animated.Value(0),
    fade: new Animated.Value(1),
    zoom: new Animated.Value(1),
  };
  const lerp = (value: Animated.Value, from: number, to: number) =>
    value.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
  const along = (values: number[]) => v.route.interpolate({ inputRange: ARROW.t, outputRange: values });
  const clipWidth = (ROUTE.wipeTo - ROUTE.wipeFrom) * K;

  const style = {
    root: { opacity: v.fade },
    contours: { opacity: v.backdrop, transform: [{ scale: lerp(v.backdrop, 1.06, 1) }] },
    logo: { transform: [{ scale: v.zoom }] },
    glow: { opacity: v.backdrop, transform: [{ scale: lerp(v.backdrop, 0.7, 1) }] },
    // Recorte que anda para a direita com a imagem da rota parada por dentro:
    // a rota aparece da esquerda para a direita (ela é monotônica em x).
    clip: { transform: [{ translateX: lerp(v.route, -clipWidth, 0) }] },
    clipInner: { transform: [{ translateX: lerp(v.route, clipWidth, 0) }] },
    start: { transform: [{ scale: v.start }] },
    arrow: {
      opacity: v.arrow,
      transform: [
        { translateX: along(ARROW.x.map((x) => x * K)) },
        { translateY: along(ARROW.y.map((y) => y * K)) },
        {
          rotate: v.route.interpolate({
            inputRange: ARROW.t,
            outputRange: ARROW.angle.map((a) => `${a}deg`),
          }),
        },
        { scale: lerp(v.arrow, 0.6, 1) },
      ],
    },
    ripple: {
      opacity: v.ripple.interpolate({ inputRange: [0, 0.1, 1], outputRange: [0, 0.9, 0] }),
      transform: [{ scaleX: lerp(v.ripple, 0.2, 2.4) }, { scaleY: lerp(v.ripple, 0.11, 1.32) }],
    },
    pinShadow: { opacity: lerp(v.pin, 0, 0.28), transform: [{ scale: lerp(v.pin, 0.3, 1) }] },
    pin: {
      opacity: v.pin.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 1] }),
      transform: [{ translateY: lerp(v.pin, -PIN_DROP, 0) }],
    },
    text: { opacity: v.text, transform: [{ translateY: lerp(v.text, 12, 0) }] },
  };
  return { v, style };
}

type SplashAnimation = ReturnType<typeof createAnimation>;

function timing(
  value: Animated.Value,
  toValue: number,
  duration: number,
  easing: (t: number) => number,
  delay = 0,
) {
  return Animated.timing(value, { toValue, duration, easing, delay, useNativeDriver: true });
}

/** Linha do tempo completa (ms contados a partir da troca com a splash nativa). */
function intro({ v }: SplashAnimation) {
  return Animated.sequence([
    Animated.parallel([
      timing(v.backdrop, 1, 900, Easing.out(Easing.quad), 80),
      Animated.spring(v.start, { toValue: 1, delay: 120, friction: 5, tension: 150, useNativeDriver: true }),
      Animated.sequence([
        timing(v.arrow, 1, 160, Easing.linear, 200),
        timing(v.arrow, 0, 140, Easing.linear, 560),
      ]),
      timing(v.route, 1, 700, Easing.inOut(Easing.cubic), 240),
      timing(v.text, 1, 500, Easing.out(Easing.cubic), 700),
      timing(v.pin, 1, 520, Easing.bounce, 900),
      timing(v.ripple, 1, 650, Easing.out(Easing.cubic), 1180),
    ]),
    Animated.delay(120),
  ]);
}

/** Versão sem movimento (acessibilidade): tudo já no lugar, só esmaecimentos. */
function calmIntro({ v }: SplashAnimation) {
  v.start.setValue(1);
  v.route.setValue(1);
  v.pin.setValue(1);
  return Animated.sequence([
    Animated.parallel([timing(v.backdrop, 1, 300, Easing.linear), timing(v.text, 1, 300, Easing.linear)]),
    Animated.delay(700),
  ]);
}

function outro({ v }: SplashAnimation, calm: boolean) {
  return Animated.parallel([
    timing(v.fade, 0, 300, Easing.in(Easing.quad)),
    timing(v.zoom, calm ? 1 : 1.12, 300, Easing.in(Easing.quad)),
  ]);
}

export function AnimatedSplash() {
  const [anim] = useState(createAnimation);
  const [phase, setPhase] = useState<'intro' | 'exit' | 'done'>('intro');
  const run = useRef({
    started: false,
    exiting: false,
    calm: false,
    current: null as Animated.CompositeAnimation | null,
  });

  const finish = useCallback(() => {
    const r = run.current;
    if (r.exiting) return;
    r.exiting = true;
    SplashScreen.hide(); // caso o toque chegue antes da troca
    r.current?.stop();
    setPhase('exit');
    r.current = outro(anim, r.calm);
    r.current.start(() => setPhase('done'));
  }, [anim]);

  const begin = useCallback(() => {
    const r = run.current;
    if (r.started) return;
    r.started = true;
    // A primeira tela desta camada é igual à splash nativa: já dá para escondê-la.
    SplashScreen.hide();
    void reduceMotion.then((calm) => {
      if (r.exiting) return;
      r.calm = calm;
      r.current = calm ? calmIntro(anim) : intro(anim);
      r.current.start(({ finished }) => {
        if (finished) finish();
      });
    });
  }, [anim, finish]);

  useEffect(() => {
    // Se a imagem do mapa não avisar que carregou, começa assim mesmo;
    // e nunca deixa a abertura presa na frente do app.
    const late = setTimeout(begin, 1200);
    const failsafe = setTimeout(finish, FAILSAFE_MS);
    return () => {
      clearTimeout(late);
      clearTimeout(failsafe);
    };
  }, [begin, finish]);

  if (phase === 'done') return null;
  const { style } = anim;

  return (
    <Animated.View
      style={[
        StyleSheet.absoluteFill,
        styles.root,
        style.root,
        { pointerEvents: phase === 'exit' ? 'none' : 'auto' },
      ]}
    >
      <StatusBar style="light" />
      <Animated.Image
        source={IMAGES.contours}
        resizeMode="cover"
        fadeDuration={0}
        style={[StyleSheet.absoluteFill, style.contours]}
      />
      <Pressable
        style={styles.center}
        onPress={finish}
        accessibilityRole="button"
        accessibilityLabel="MapsOffline. Suas rotas, mesmo sem internet."
        accessibilityHint="Toque para pular a abertura"
      >
        <Animated.View style={[styles.logo, style.logo]}>
          <Animated.Image source={IMAGES.glow} fadeDuration={0} style={[styles.glow, style.glow]} />
          <Image
            source={IMAGES.map}
            fadeDuration={0}
            style={styles.logo}
            onLoad={begin}
            onError={begin}
          />
          <Animated.View style={[styles.clip, style.clip]}>
            <Animated.Image
              source={IMAGES.route}
              fadeDuration={0}
              style={[styles.clipImage, style.clipInner]}
            />
          </Animated.View>
          <Animated.View style={[styles.start, style.start]} />
          <Animated.Image source={IMAGES.arrow} fadeDuration={0} style={[styles.arrow, style.arrow]} />
          <Animated.View style={[styles.ripple, style.ripple]} />
          <Animated.View style={[styles.pinShadow, style.pinShadow]} />
          <Animated.Image source={IMAGES.pin} fadeDuration={0} style={[styles.pin, style.pin]} />
          <Animated.View style={[styles.texts, style.text]}>
            <Text style={styles.title} maxFontSizeMultiplier={1.3}>
              MapsOffline
            </Text>
            <Text style={styles.tagline} maxFontSizeMultiplier={1.3}>
              Suas rotas, mesmo sem internet
            </Text>
          </Animated.View>
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

const clipLeft = ROUTE.wipeFrom * K;
const tipX = ROUTE.end.x * K;
const tipY = ROUTE.end.y * K;
const startSize = START_MARKER.r * 2 * K;

const styles = StyleSheet.create({
  root: { backgroundColor: SPLASH_BACKGROUND, zIndex: 1000 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  logo: { width: S, height: S },
  glow: { position: 'absolute', left: -S * 0.4, top: -S * 0.4, width: S * 1.8, height: S * 1.8 },
  clip: {
    position: 'absolute',
    left: clipLeft,
    top: 0,
    width: (ROUTE.wipeTo - ROUTE.wipeFrom) * K,
    height: S,
    overflow: 'hidden',
  },
  clipImage: { position: 'absolute', left: -clipLeft, top: 0, width: S, height: S },
  start: {
    position: 'absolute',
    left: ROUTE.start.x * K - startSize / 2,
    top: ROUTE.start.y * K - startSize / 2,
    width: startSize,
    height: startSize,
    borderRadius: startSize / 2,
    borderWidth: (START_MARKER.r - START_MARKER.hole) * K,
    borderColor: '#0B4EA2',
    backgroundColor: '#FFFFFF',
  },
  arrow: {
    position: 'absolute',
    left: -ARROW_SIZE / 2,
    top: -ARROW_SIZE / 2,
    width: ARROW_SIZE,
    height: ARROW_SIZE,
  },
  ripple: {
    position: 'absolute',
    left: tipX - RIPPLE_SIZE / 2,
    top: tipY - RIPPLE_SIZE / 2,
    width: RIPPLE_SIZE,
    height: RIPPLE_SIZE,
    borderRadius: RIPPLE_SIZE / 2,
    borderWidth: 2,
    borderColor: '#EA4335',
  },
  pinShadow: {
    position: 'absolute',
    left: tipX - 11,
    top: tipY - 4,
    width: 22,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#000000',
  },
  pin: {
    position: 'absolute',
    left: (ROUTE.end.x - PIN.tipX) * K,
    top: (ROUTE.end.y - PIN.tipY) * K,
    width: PIN.width * K,
    height: PIN.height * K,
  },
  texts: {
    position: 'absolute',
    top: (MAP_BOTTOM + 110) * K,
    left: -80,
    right: -80,
    alignItems: 'center',
  },
  title: { color: '#FFFFFF', fontSize: 30, fontWeight: '800', letterSpacing: 0.3 },
  tagline: { marginTop: 4, color: 'rgba(255,255,255,0.85)', fontSize: 15 },
});
