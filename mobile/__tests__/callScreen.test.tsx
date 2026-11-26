/**
 * Triple tap -> "Call 988" screen, rendered for real with a fake clock: after the 5-second window
 * it shows what would have happened, and in safe mode nothing ever reaches the dialer.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as IntentLauncher from 'expo-intent-launcher';
import { Linking } from 'react-native';

import Call988 from '../src/app/(app)/safety/call';
import S from '../src/strings';

const mockFeedback = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: () => true }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../src/state/session', () => ({ useSession: () => ({ isSynthetic: false }) }));
jest.mock('../src/badge/BadgeProvider', () => ({
  useBadge: () => ({ feedback: mockFeedback }),
  useBadgeInterceptor: () => undefined,
}));
jest.mock('expo-intent-launcher', () => ({ startActivityAsync: jest.fn() }));

beforeEach(() => {
  jest.useFakeTimers();
  mockFeedback.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
});

test('after 5 seconds, safe mode shows what would have happened and dials nothing', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await render(<Call988 />);
  expect(screen.getByTestId('call-countdown')).toBeTruthy();
  expect(screen.getByTestId('call-countdown-label')).toHaveTextContent(S.safety.countdownCall(5));

  await act(async () => {
    jest.advanceTimersByTime(5000);
  });

  expect(await screen.findByTestId('call-outcome')).toHaveTextContent(S.safety.callSafeIos);
  expect(openURL).not.toHaveBeenCalled();
  expect(IntentLauncher.startActivityAsync).not.toHaveBeenCalled();
});

test('Cancel inside the window stops everything', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await render(<Call988 />);
  await act(async () => {
    jest.advanceTimersByTime(2000);
  });
  await act(async () => {
    fireEvent.press(screen.getByTestId('call-cancel'));
  });
  expect(screen.getByTestId('call-cancelled')).toBeTruthy();
  expect(mockFeedback).toHaveBeenCalledWith('cancel');
  await act(async () => {
    jest.advanceTimersByTime(10000);
  });
  expect(screen.queryByTestId('call-outcome')).toBeNull();
  expect(openURL).not.toHaveBeenCalled();
});
