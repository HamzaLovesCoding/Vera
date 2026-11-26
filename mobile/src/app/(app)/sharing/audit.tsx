import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator } from 'react-native';

import type { AuditEntry } from '../../../api/types';
import { AppText } from '../../../components/AppText';
import { Notice } from '../../../components/Banners';
import { Card } from '../../../components/Card';
import { Screen } from '../../../components/Screen';
import { auditActionLabel } from '../../../sharing/format';
import { useSession } from '../../../state/session';
import { S } from '../../../strings';
import { colors } from '../../../theme';
import { formatDateTime } from '../../../util/format';

export default function AuditLog() {
  const { api } = useSession();
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      api.sharing
        .auditLog()
        .then(setEntries)
        .catch(() => setError(S.common.errorNetwork));
    }, [api]),
  );

  return (
    <Screen title={S.sharing.auditTitle} back testID="audit-screen">
      {error ? <Notice text={error} tone="notSure" /> : null}
      {!entries && !error ? <ActivityIndicator size="large" color={colors.primary} accessibilityLabel={S.common.loading} /> : null}
      {entries && entries.length === 0 ? <AppText variant="muted">{S.sharing.auditEmpty}</AppText> : null}
      {entries?.map((e, i) => (
        <Card key={`${e.at}-${i}`} testID="audit-entry">
          <AppText variant="body" bold>
            {S.sharing.auditRow(e.clinician_display_name, auditActionLabel(e.action), e.resource)}
          </AppText>
          <AppText variant="muted">{formatDateTime(e.at)}</AppText>
        </Card>
      ))}
    </Screen>
  );
}
