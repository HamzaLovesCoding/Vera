import { Modal, StyleSheet, View } from 'react-native';

import { colors, radius, space } from '../theme';
import { AppText } from './AppText';
import { Button, type ButtonVariant } from './Button';

export type DialogAction = { label: string; onPress: () => void; variant?: ButtonVariant; testID?: string };

type Props = { visible: boolean; title: string; body?: string; actions: DialogAction[]; onDismiss: () => void; children?: React.ReactNode };

/** A calm, accessible dialog that also works in the web preview (Alert.alert does not). */
export function ConfirmDialog({ visible, title, body, actions, onDismiss, children }: Props) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onDismiss}>
      <View style={styles.backdrop}>
        <View style={styles.dialog} accessibilityViewIsModal accessibilityRole="alert">
          <AppText variant="heading">{title}</AppText>
          {body ? <AppText variant="body">{body}</AppText> : null}
          {children}
          <View style={styles.actions}>
            {actions.map((a) => (
              <Button key={a.label} testID={a.testID} label={a.label} variant={a.variant ?? 'secondary'} onPress={a.onPress} />
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(19,35,42,0.45)', justifyContent: 'center', padding: space.lg },
  dialog: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.md,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
  actions: { gap: space.sm },
});
