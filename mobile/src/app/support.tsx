import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api } from '../api/client';
import type { SafetyContacts } from '../api/types';
import { S } from '../copy/strings';
import { joinNames, openDialer988, text988 } from '../safety/actions';
import { Body, Button } from '../ui/components';
import { goBack } from '../ui/nav';
import { colors, font, space, type } from '../ui/theme';

/**
 * Shown when journal extraction returns risk_flag=true, and reachable any time.
 * Calm, no diagnosis, no judgement: just people to talk to. This is the only
 * screen that uses the crisis red.
 */
export default function Support() {
  const [contacts, setContacts] = useState<SafetyContacts | null>(null);

  useEffect(() => {
    api.get<SafetyContacts | null>('/safety/contacts').then(setContacts).catch(() => {});
  }, []);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.crisisSoft }}>
      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingTop: space.xl * 1.5 }}>
        <Text accessibilityRole="header" style={{ fontSize: type.title, fontFamily: font.bold, letterSpacing: -0.6, color: colors.text, lineHeight: type.title * 1.2 }}>
          {S.support.title}
        </Text>
        <Body>{S.support.body}</Body>
        <View style={{ gap: space.md }}>
          <Button big variant="crisis" label={S.support.call988} sub={S.support.lifeline} onPress={() => void openDialer988()} />
          <Button variant="secondary" label={S.support.text988} onPress={() => void text988()} />
          {contacts?.contacts.length ? (
            <Button
              variant="secondary"
              label={S.support.textContact(joinNames(contacts.contacts))}
              onPress={() => router.push('/safety/text')}
            />
          ) : null}
        </View>
        <Body muted>{S.support.emergency}</Body>
        <Button variant="quiet" label={S.support.back} onPress={goBack} />
      </ScrollView>
    </SafeAreaView>
  );
}
