import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor configuration for packaging the FleetOps Driver PWA (/driver)
 * as a native Android and iOS app while reusing the same React codebase
 * and Firebase backend (liveLocations, trackPoints, deviceTokens).
 */
const config: CapacitorConfig = {
  appId: 'com.fleetops.driver',
  appName: 'FleetOps Driver',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    iosScheme: 'capacitor',
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#042f2e',
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  ios: {
    backgroundColor: '#042f2e',
    contentInset: 'automatic',
    scheme: 'FleetOpsDriver',
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
    LocalNotifications: {
      smallIcon: 'ic_stat_fleetops',
      iconColor: '#0d9488',
      sound: 'default',
    },
  },
};

export default config;
