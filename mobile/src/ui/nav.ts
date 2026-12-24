import { router } from 'expo-router';

/** Back, or home when this screen was opened with nothing behind it (where plain back does nothing). */
export function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}
