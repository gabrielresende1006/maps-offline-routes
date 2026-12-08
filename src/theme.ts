import { Platform, type ViewStyle } from 'react-native';

export const colors = {
  primary: '#1A73E8',
  primaryDark: '#1557B0',
  primarySoft: '#E8F0FE',
  nav: '#0F7B4F',
  navDark: '#0B5E3C',
  navSoft: '#E6F4EA',
  danger: '#D93025',
  dangerSoft: '#FCE8E6',
  warning: '#F29900',
  warningDark: '#B06000',
  warningSoft: '#FEF7E0',
  text: '#202124',
  textSecondary: '#5F6368',
  textMuted: '#80868B',
  bg: '#F6F8FB',
  card: '#FFFFFF',
  border: '#E0E0E0',
  divider: '#EEF0F2',
  /** Rota escolhida no mapa */
  route: '#1A73E8',
  routeCasing: '#0B4EA2',
  /** Rotas alternativas */
  routeAlt: '#A8B3C1',
  routeAltCasing: '#7A8796',
  /** Volta (fim → início) */
  routeBack: '#0F9D58',
  routeBackCasing: '#0B6E3E',
  start: '#188038',
  stop: '#F29900',
  end: '#D93025',
};

export const radius = { sm: 8, md: 12, lg: 16, xl: 24, pill: 999 };

export const shadow = (elevation = 3): ViewStyle =>
  Platform.select<ViewStyle>({
    android: { elevation },
    default: {
      shadowColor: '#000',
      shadowOpacity: 0.12 + elevation * 0.01,
      shadowRadius: elevation * 1.5,
      shadowOffset: { width: 0, height: Math.ceil(elevation / 2) },
    },
  }) ?? {};
