import React, { useState, useEffect } from 'react';
import { View, StyleProp, ViewStyle } from 'react-native';
import { Avatar, useTheme } from 'react-native-paper';
import { Image } from 'expo-image';

interface UserAvatarProps {
  uri?: string | null;
  name?: string | null;
  size?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Renders a circular user avatar using expo-image with memory-disk caching.
 * Shows the user's initials underneath while loading and as a fallback if the image fails to load.
 */
export const UserAvatar: React.FC<UserAvatarProps> = ({
  uri,
  name,
  size = 50,
  style,
}) => {
  const theme = useTheme();
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [uri]);

  const initials = (name ?? 'U').slice(0, 2).toUpperCase();
  const showImage = Boolean(uri && !hasError);

  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          overflow: 'hidden',
          backgroundColor: theme.colors.primary,
          justifyContent: 'center',
          alignItems: 'center',
        },
        style,
      ]}
    >
      <Avatar.Text
        size={size}
        label={initials}
        style={{ backgroundColor: theme.colors.primary }}
        color="#000000"
      />
      {showImage && (
        <Image
          source={{ uri: uri! }}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: size,
            height: size,
            borderRadius: size / 2,
            zIndex: 1,
          }}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={150}
          onError={(e) => {
            console.warn('[UserAvatar] Failed to load avatar:', uri, e?.error);
            setHasError(true);
          }}
        />
      )}
    </View>
  );
};

