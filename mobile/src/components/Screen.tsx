import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { S } from '../strings';
import { colors, MIN_TOUCH, radius, space } from '../theme';
import { AppText } from './AppText';
import { SafeModeBanner, SyntheticBanner } from './Banners';

type Props = {
  title?: string;
  /** Show a Back button (true = router.back(), or a custom handler). */
  back?: boolean | (() => void);
  backLabel?: string;
  children: ReactNode;
  /** Pinned under the scrolling content (main actions). */
  footer?: ReactNode;
  scroll?: boolean;
  showSafeMode?: boolean;
  background?: string;
  testID?: string;
};

export function Screen({ title, back, backLabel, children, footer, scroll = true, showSafeMode = false, background, testID }: Props) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const onBack = typeof back === 'function' ? back : () => (router.canGoBack() ? router.back() : router.replace('/'));
  const bg = background ?? colors.background;

  const header = (
    <View style={styles.header}>
      {back ? (
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel={backLabel ?? S.common.back}
          hitSlop={8}
          style={({ pressed }) => [styles.back, pressed ? styles.backPressed : null]}
        >
          <AppText variant="body" color={colors.primary} bold>
            {`‹ ${backLabel ?? S.common.back}`}
          </AppText>
        </Pressable>
      ) : null}
      <SyntheticBanner />
      {showSafeMode ? <SafeModeBanner /> : null}
      {title ? <AppText variant="title">{title}</AppText> : null}
    </View>
  );

  const body = (
    <>
      {header}
      <View style={styles.content}>{children}</View>
    </>
  );

  return (
    <KeyboardAvoidingView
      testID={testID}
      style={[styles.root, { backgroundColor: bg, paddingTop: insets.top }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {scroll ? (
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {body}
        </ScrollView>
      ) : (
        <View style={[styles.scroll, styles.flex]}>{body}</View>
      )}
      {footer ? <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, space.md), backgroundColor: bg }]}>{footer}</View> : null}
      {!footer ? <View style={{ height: insets.bottom }} /> : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  scroll: { paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.md, maxWidth: 720, width: '100%', alignSelf: 'center' },
  header: { gap: space.sm, paddingTop: space.md },
  back: { minHeight: MIN_TOUCH - 8, justifyContent: 'center', alignSelf: 'flex-start', borderRadius: radius.sm, paddingRight: space.md },
  backPressed: { backgroundColor: colors.surfaceAlt },
  content: { gap: space.md },
  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    gap: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
});
