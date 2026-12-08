import { MaterialIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { useSettings } from '../../services/settings';
import { colors, radius, shadow } from '../../theme';

/**
 * Botão para trocar entre o mapa padrão e o híbrido (satélite com ruas e nomes).
 * Mostra o tipo para o qual vai trocar, como nos apps de mapa.
 */
export function MapTypeButton({
  compact,
  satelliteOffline,
  style,
}: {
  /** Só o ícone (telas com pouco espaço, como a navegação). */
  compact?: boolean;
  /** Híbrido escolhido, mas sem internet: mostra o aviso. */
  satelliteOffline?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { settings, update } = useSettings();
  const hybrid = settings.mapType === 'hybrid';
  const toggle = () => update({ mapType: hybrid ? 'standard' : 'hybrid' });
  const label = hybrid ? 'Mapa' : 'Satélite';
  return (
    <View style={[styles.wrap, style]} pointerEvents="box-none">
      <Pressable
        onPress={toggle}
        accessibilityRole="button"
        accessibilityLabel={hybrid ? 'Mostrar mapa padrão' : 'Mostrar mapa híbrido (satélite com ruas)'}
        hitSlop={6}
        style={({ pressed }) => [compact ? styles.round : styles.pill, pressed && styles.pressed]}
      >
        <MaterialIcons name={hybrid ? 'map' : 'satellite-alt'} size={compact ? 22 : 18} color={colors.primary} />
        {compact ? null : <Text style={styles.text}>{label}</Text>}
      </Pressable>
      {satelliteOffline ? (
        <View style={styles.note}>
          <MaterialIcons name="cloud-off" size={13} color={colors.warningDark} />
          <Text style={styles.noteText}>Satélite precisa de internet</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'flex-end', gap: 6 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    ...shadow(4),
  },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    ...shadow(4),
  },
  pressed: { opacity: 0.7 },
  text: { color: colors.primary, fontWeight: '700', fontSize: 14 },
  note: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.warningSoft,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  noteText: { color: colors.warningDark, fontSize: 11, fontWeight: '700' },
});
