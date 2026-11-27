import React, { useState } from 'react';
import { View, StyleSheet, Dimensions, StatusBar } from 'react-native';
import { Text, Appbar, IconButton, Button, ActivityIndicator, useTheme } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { CameraView, useCameraPermissions, scanFromURLAsync } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import * as Clipboard from 'expo-clipboard';
import { CustomAlert } from '../../src/providers/AlertProvider';

const { width, height } = Dimensions.get('window');
const SCAN_AREA_SIZE = width * 0.72;

export default function QrScannerScreen() {
  const theme = useTheme();
  const router = useRouter();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [torch, setTorch] = useState(false);
  const [processingImage, setProcessingImage] = useState(false);

  const handleBarcodeScanned = async ({ data }: { data: string }) => {
    if (scanned) return;
    setScanned(true);
    processScannedData(data);
  };

  const processScannedData = (data: string) => {
    const trimmed = data.trim();

    // Check if it's a Frincy folder invite token or deep link
    let token: string | null = null;
    if (trimmed.includes('token=')) {
      const match = trimmed.match(/token=([A-Za-z0-9_-]+)/);
      if (match && match[1]) token = match[1];
    } else if (/^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/.test(trimmed) || /^[A-Za-z0-9]{8}$/.test(trimmed)) {
      token = trimmed;
    }

    if (token) {
      // Direct navigate to join folder screen with token prefilled
      router.replace({
        pathname: '/join',
        params: { token: token.toUpperCase() },
      });
      return;
    }

    // Otherwise show detected result with copy action
    CustomAlert.alert(
      'QR Code Scanned',
      trimmed,
      [
        {
          text: 'Scan Again',
          style: 'cancel',
          onPress: () => setScanned(false),
        },
        {
          text: 'Copy Content',
          onPress: async () => {
            await Clipboard.setStringAsync(trimmed);
            CustomAlert.alert('Copied', 'Scanned text copied to clipboard.');
            router.back();
          },
        },
      ]
    );
  };

  const handlePickFromGallery = async () => {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        CustomAlert.alert('Permission Denied', 'Media library access is required to pick a photo.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        quality: 1,
      });

      if (result.canceled || !result.assets[0]?.uri) return;

      setProcessingImage(true);
      const uri = result.assets[0].uri;
      const scannedCodes = await scanFromURLAsync(uri, ['qr']);

      if (scannedCodes && scannedCodes.length > 0) {
        processScannedData(scannedCodes[0].data);
      } else {
        CustomAlert.alert('No QR Code Found', 'Could not detect a QR code in the selected image.');
      }
    } catch (e: any) {
      CustomAlert.alert('Scan Failed', e.message || 'Could not scan the image.');
    } finally {
      setProcessingImage(false);
    }
  };

  if (!permission) {
    return (
      <View style={[styles.container, styles.center, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
        <Text style={{ color: theme.colors.onBackground, marginTop: 16 }}>Initializing camera...</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
        <Appbar.Header style={{ backgroundColor: theme.colors.surface }}>
          <Appbar.BackAction onPress={() => router.back()} color={theme.colors.onSurface} />
          <Appbar.Content title="QR Scanner" titleStyle={{ color: theme.colors.onSurface }} />
        </Appbar.Header>

        <View style={styles.permissionContent}>
          <IconButton icon="camera-off" size={64} iconColor={theme.colors.error} />
          <Text variant="titleMedium" style={{ color: theme.colors.onBackground, fontWeight: 'bold', marginVertical: 12, textAlign: 'center' }}>
            Camera Permission Needed
          </Text>
          <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant, textAlign: 'center', marginBottom: 24, paddingHorizontal: 20 }}>
            Camera access is required to scan QR codes for business invites.
          </Text>
          <Button
            mode="contained"
            onPress={requestPermission}
            buttonColor={theme.colors.primary}
            textColor="#000000"
            style={{ width: '80%', marginBottom: 12, borderRadius: 10 }}
          >
            Grant Permission
          </Button>
          <Button
            mode="outlined"
            icon="image"
            onPress={handlePickFromGallery}
            textColor={theme.colors.onSurface}
            style={{ width: '80%', borderRadius: 10, borderColor: theme.colors.outline }}
          >
            Scan from Gallery
          </Button>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <StatusBar
        barStyle={theme.dark ? 'light-content' : 'dark-content'}
        backgroundColor={theme.colors.background}
      />
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        enableTorch={torch}
        barcodeScannerSettings={{
          barcodeTypes: ['qr'],
        }}
        onBarcodeScanned={scanned ? undefined : handleBarcodeScanned}
      />

      {/* Top Overlay */}
      <View style={styles.topBar}>
        <IconButton
          icon="arrow-left"
          iconColor={theme.colors.onSurface}
          size={24}
          onPress={() => router.back()}
          style={[styles.iconCircle, { backgroundColor: theme.colors.surface }]}
        />
        <Text
          variant="titleMedium"
          style={{
            color: theme.colors.onSurface,
            backgroundColor: theme.colors.surface,
            paddingHorizontal: 14,
            paddingVertical: 6,
            borderRadius: 16,
            fontWeight: 'bold',
            overflow: 'hidden',
          }}
        >
          Scan QR Code
        </Text>
        <IconButton
          icon={torch ? 'flashlight' : 'flashlight-off'}
          iconColor={theme.colors.onSurface}
          size={24}
          onPress={() => setTorch(!torch)}
          style={[styles.iconCircle, { backgroundColor: theme.colors.surface }]}
        />
      </View>

      {/* Viewfinder Target */}
      <View style={styles.viewfinderContainer} pointerEvents="none">
        <View style={styles.viewfinder}>
          <View style={[styles.corner, styles.topLeft, { borderColor: theme.colors.primary }]} />
          <View style={[styles.corner, styles.topRight, { borderColor: theme.colors.primary }]} />
          <View style={[styles.corner, styles.bottomLeft, { borderColor: theme.colors.primary }]} />
          <View style={[styles.corner, styles.bottomRight, { borderColor: theme.colors.primary }]} />
        </View>
        <Text style={[styles.helperText, { color: theme.colors.onSurface, backgroundColor: theme.colors.surface }]}>
          Align QR code inside the frame to scan
        </Text>
      </View>

      {/* Bottom controls */}
      <View style={styles.bottomBar}>
        <Button
          mode="contained"
          icon="image"
          onPress={handlePickFromGallery}
          loading={processingImage}
          buttonColor={theme.colors.surface}
          textColor={theme.colors.onSurface}
          style={[styles.bottomBtn, { borderColor: theme.colors.outline, borderWidth: 1 }]}
        >
          Gallery
        </Button>
        <Button
          mode="contained"
          icon="keyboard"
          onPress={() => router.replace('/join')}
          buttonColor={theme.colors.primary}
          textColor="#000000"
          style={styles.bottomBtn}
        >
          Enter Code
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  center: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  permissionContent: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  topBar: {
    position: 'absolute',
    top: 40,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    zIndex: 10,
  },
  iconCircle: {
    borderRadius: 24,
  },
  viewfinderContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  viewfinder: {
    width: SCAN_AREA_SIZE,
    height: SCAN_AREA_SIZE,
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: 28,
    height: 28,
  },
  topLeft: {
    top: 0,
    left: 0,
    borderTopWidth: 4,
    borderLeftWidth: 4,
    borderTopLeftRadius: 8,
  },
  topRight: {
    top: 0,
    right: 0,
    borderTopWidth: 4,
    borderRightWidth: 4,
    borderTopRightRadius: 8,
  },
  bottomLeft: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    borderBottomLeftRadius: 8,
  },
  bottomRight: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderBottomRightRadius: 8,
  },
  helperText: {
    fontSize: 13,
    marginTop: 24,
    fontWeight: '500',
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 20,
    overflow: 'hidden',
  },
  bottomBar: {
    position: 'absolute',
    bottom: 40,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 16,
    paddingHorizontal: 20,
    zIndex: 10,
  },
  bottomBtn: {
    borderRadius: 12,
  },
});
