import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';

import { AnimatedSplash } from '@/components/splash/AnimatedSplash';
import { SettingsProvider } from '@/services/settings';
import { colors } from '@/theme';

// Mantém a splash nativa até a abertura animada (idêntica a ela) estar pronta para
// assumir; quem a esconde é o AnimatedSplash. Fade curto: a troca é imperceptível.
SplashScreen.preventAutoHideAsync().catch(() => undefined);
SplashScreen.setOptions({ duration: 200, fade: true });

export default function RootLayout() {
  return (
    <SettingsProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.card },
          headerTintColor: colors.text,
          headerTitleStyle: { fontWeight: '700' },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'Minhas rotas' }} />
        <Stack.Screen name="planner" options={{ title: 'Nova rota' }} />
        <Stack.Screen name="route/[id]" options={{ title: 'Rota' }} />
        <Stack.Screen name="navigate/[id]" options={{ headerShown: false, gestureEnabled: false, animation: 'fade' }} />
        <Stack.Screen name="settings" options={{ title: 'Configurações' }} />
      </Stack>
      <AnimatedSplash />
    </SettingsProvider>
  );
}
