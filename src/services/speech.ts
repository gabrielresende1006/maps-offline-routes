import * as Speech from 'expo-speech';

/** Voz de navegação usando o sintetizador do próprio aparelho (funciona offline). */
export async function speak(text: string, { rate = 1, interrupt = true } = {}) {
  if (!text) return;
  try {
    if (interrupt) await Speech.stop();
    Speech.speak(text, { language: 'pt-BR', rate, pitch: 1 });
  } catch {
    // sem voz disponível: segue só com as instruções na tela
  }
}

export function stopSpeaking() {
  Speech.stop().catch(() => undefined);
}

/** Verifica se o aparelho tem voz em português instalada. */
export async function hasPortugueseVoice(): Promise<boolean> {
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    return voices.length === 0 || voices.some((v) => v.language?.toLowerCase().startsWith('pt'));
  } catch {
    return true;
  }
}
