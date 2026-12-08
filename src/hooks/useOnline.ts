import { useNetworkState } from 'expo-network';

/** Diz se o aparelho tem internet. `known` = já sabemos o estado da rede. */
export function useOnline(): { online: boolean; known: boolean } {
  const state = useNetworkState();
  const known = state.isConnected !== undefined;
  const online = !!state.isConnected && state.isInternetReachable !== false;
  return { online, known };
}
