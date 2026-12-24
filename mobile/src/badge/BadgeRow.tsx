import { router } from 'expo-router';

import { S } from '../copy/strings';
import { ListRow } from '../ui/components';
import { useBadgeBle } from './ble';

/** The badge and whether it's connected, on the home and settings screens. */
export function BadgeRow() {
  const { status, media } = useBadgeBle();
  const state =
    status === 'connected'
      ? media === 'unreachable' || media === 'not_paired'
        ? S.badge.connectedNoMedia
        : S.badge.connected
      : status === 'waiting'
        ? S.badge.waiting
        : S.badge.notConnected;
  return (
    <ListRow icon="radio-button-on-outline" title={S.badge.connectTitle} subtitle={state} onPress={() => router.push('/settings/badge')} />
  );
}
