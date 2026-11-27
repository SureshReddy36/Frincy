import React from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { useTheme, Appbar, List, Surface } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function FolderPermissionsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header style={{ backgroundColor: theme.colors.surface }} statusBarHeight={insets.top}>
        <Appbar.BackAction onPress={() => router.back()} />
        <Appbar.Content title="Role Permissions" />
      </Appbar.Header>

      <ScrollView contentContainerStyle={styles.content}>
        <Surface style={[styles.surface, { backgroundColor: theme.colors.surface }]} elevation={1}>
          <List.Item
            title="OWNER"
            description="Full access: Can VIEW, CREATE, EDIT, and DELETE customers and transactions, export PDFs, share QR invites, and manage folder members."
            left={props => <List.Icon {...props} icon="shield-crown" color={theme.colors.primary} />}
            titleStyle={{ fontWeight: 'bold' }}
            descriptionNumberOfLines={4}
            style={[styles.divider, { borderBottomColor: theme.dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)' }]}
          />
          <List.Item
            title="STAFF"
            description="Can VIEW, CREATE, and EDIT customers and transactions inside shared folders, and export PDFs. Cannot DELETE records or manage folder members unless granted permission."
            left={props => <List.Icon {...props} icon="account-group" color={theme.colors.secondary} />}
            titleStyle={{ fontWeight: 'bold' }}
            descriptionNumberOfLines={4}
          />
        </Surface>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16 },
  surface: { borderRadius: 12, overflow: 'hidden' },
  divider: { borderBottomWidth: 1 },
});
