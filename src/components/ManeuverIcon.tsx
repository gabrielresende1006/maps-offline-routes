import { MaterialIcons } from '@expo/vector-icons';

import { maneuverIcon } from '../lib/maneuvers';
import { colors } from '../theme';

export function ManeuverIcon({ type, size = 28, color = colors.text }: { type: number; size?: number; color?: string }) {
  return <MaterialIcons name={maneuverIcon(type)} size={size} color={color} />;
}
