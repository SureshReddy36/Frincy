import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';

const DEVICE_ID_KEY = 'unique_installation_device_id';

/**
 * Returns a persistent, unique installation ID for this physical device/app instance.
 * Unlike Device.osBuildId (which is shared by all devices on the same OS build),
 * this UUID is unique to each installed app instance and persists across sessions.
 */
export async function getUniqueDeviceId(): Promise<string> {
  try {
    let deviceId = await SecureStore.getItemAsync(DEVICE_ID_KEY);
    if (!deviceId) {
      const prefix = Device.osName ? Device.osName.toLowerCase() : 'device';
      deviceId = `${prefix}_${Crypto.randomUUID()}`;
      await SecureStore.setItemAsync(DEVICE_ID_KEY, deviceId);
    }
    return deviceId;
  } catch {
    // Fallback if secure store fails
    return `${Device.osName || 'device'}_${Device.modelName || 'app'}`;
  }
}

