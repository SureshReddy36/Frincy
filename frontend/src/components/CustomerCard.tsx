import React from 'react';
import { View, StyleSheet, TouchableOpacity, Linking } from 'react-native';
import { Text, Avatar, useTheme, Divider, IconButton } from 'react-native-paper';
import { Customer } from '../database/models';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { formatDialNumber } from '../utils/currency';
import { CustomAlert } from '../providers/AlertProvider';

interface Props {
  customer: Customer;
  onPress: () => void;
  onLongPress?: () => void;
  selected?: boolean;
  index: number;
  updaterName?: string;
  onRemind?: () => void;
  currency?: string;
}

function formatRelativeTime(timestamp?: number | null): string {
  if (!timestamp) return '';
  const ms = timestamp < 1e11 ? timestamp * 1000 : timestamp;
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} minutes ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} hour${diffHours > 1 ? 's' : ''} ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  return new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export const CustomerCard = ({ customer, onPress, onLongPress, selected, index, updaterName, onRemind, currency = 'INR' }: Props) => {
  const theme = useTheme();
  const router = useRouter();

  const balance = customer.balance || 0;
  // balance < 0: customer owes money (You will get -> Red)
  // balance > 0: advance paid / you owe (You will give -> Green)
  const isYouWillGet = balance < -0.001;
  const isYouWillGive = balance > 0.001;
  const amountColor = isYouWillGet ? '#dc2626' : (isYouWillGive ? '#16a34a' : theme.colors.onSurfaceVariant);

  const getInitials = (name: string) => {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  };

  const timeLabel = formatRelativeTime(customer.updatedAt || customer.createdAt);

  return (
    <Animated.View entering={FadeInUp.delay(index * 25)}>
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={onPress}
        onLongPress={onLongPress}
        style={[
          styles.container,
          { backgroundColor: selected ? theme.colors.primaryContainer : theme.colors.surface }
        ]}
      >
        {/* Left Avatar */}
        <View style={styles.avatarWrapper}>
          {customer.avatarUrl ? (
            <Image
              source={{ uri: customer.avatarUrl }}
              style={styles.avatarImage}
              contentFit="cover"
              cachePolicy="memory-disk"
            />
          ) : (
            <Avatar.Text
              size={44}
              label={getInitials(customer.name)}
              style={{ backgroundColor: theme.dark ? 'rgba(255, 255, 255, 0.08)' : '#f1f5f9' }}
              color={theme.colors.onSurface}
              labelStyle={{ fontWeight: '700', fontSize: 16 }}
            />
          )}
        </View>

        {/* Middle Details */}
        <View style={styles.infoWrapper}>
          <Text variant="titleMedium" style={[styles.name, { color: theme.colors.onSurface }]} numberOfLines={1}>
            {customer.name}
          </Text>
          <Text variant="bodySmall" style={[styles.subtitle, { color: theme.colors.onSurfaceVariant }]} numberOfLines={1}>
            {[timeLabel || customer.phone || 'No transactions yet', updaterName ? `By ${updaterName}` : ''].filter(Boolean).join(' • ')}
          </Text>
        </View>

        {/* Right Amount & Remind & Call */}
        <View style={styles.amountWrapper}>
          <View style={styles.amountRow}>
            {/* Call icon side-by-side before the amount for every customer */}
            <TouchableOpacity
              style={styles.callButton}
              onPress={(e) => {
                e.stopPropagation();
                if (customer.phone) {
                  Linking.openURL(`tel:${formatDialNumber(customer.phone, currency)}`);
                } else {
                  CustomAlert.alert('No Phone Number', 'Add a phone number in Edit Customer to call this party.');
                }
              }}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 4 }}
            >
              <IconButton
                icon="phone"
                size={18}
                iconColor={customer.phone ? theme.colors.primary : theme.colors.onSurfaceVariant}
                style={{ margin: 0, width: 28, height: 28, opacity: customer.phone ? 1 : 0.45 }}
              />
            </TouchableOpacity>

            <Text variant="titleMedium" style={[styles.amountText, { color: amountColor }]}>
              ₹ {Math.abs(balance).toLocaleString('en-IN')}
            </Text>
          </View>
          {isYouWillGet && (
            <TouchableOpacity 
              onPress={(e) => {
                e.stopPropagation();
                if (onRemind) onRemind();
                else router.push(`/customers/reminder?customerId=${customer.id}`);
              }}
              style={styles.remindButton}
            >
              <Text variant="labelSmall" style={styles.remindText}>
                REMIND &gt;
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </TouchableOpacity>
      <Divider style={{ backgroundColor: theme.dark ? 'rgba(255, 255, 255, 0.06)' : '#f1f5f9' }} />
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  avatarWrapper: {
    marginRight: 14,
  },
  avatarImage: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  infoWrapper: {
    flex: 1,
    justifyContent: 'center',
  },
  name: {
    fontWeight: '700',
    fontSize: 16,
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 13,
  },
  amountWrapper: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    minWidth: 90,
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  callButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  amountText: {
    fontWeight: '800',
    fontSize: 16,
    letterSpacing: 0.2,
  },
  remindButton: {
    marginTop: 4,
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  remindText: {
    color: '#0284c7',
    fontWeight: '700',
    fontSize: 11,
    letterSpacing: 0.5,
  },
});
