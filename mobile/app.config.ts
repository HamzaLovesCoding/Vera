/// <reference types="node" />
import path from 'node:path';

import { loadModuleSync } from '@expo/require-utils';
import type { ConfigContext, ExpoConfig } from 'expo/config';

import type { S as Strings } from './src/strings';

// Permission texts live with every other user-facing string in src/strings.ts. That file has no
// imports, so it is safe to load here at build time. (A plain `import` would not work: Expo only
// transpiles this config file itself, not the TypeScript files it imports.)
const { S } = loadModuleSync(path.join(__dirname, 'src', 'strings.ts')) as { S: typeof Strings };
const P = S.permissions;

// Reverse-DNS app id. Change it to one your team owns before you sign a build with your own Apple team.
const APP_ID = process.env.VERA_APP_ID ?? 'org.verademo.patient';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Vera',
  slug: 'vera-patient',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'vera',
  userInterfaceStyle: 'light',
  ios: {
    bundleIdentifier: APP_ID,
    supportsTablet: false,
    infoPlist: {
      NSCameraUsageDescription: P.camera,
      NSMicrophoneUsageDescription: P.microphone,
      NSLocationWhenInUseUsageDescription: P.location,
      NSBluetoothAlwaysUsageDescription: P.bluetooth,
      NSHealthShareUsageDescription: P.healthRead,
      NSLocalNetworkUsageDescription: P.localNetwork,
      // Lets Linking.canOpenURL check the dialer and messages schemes.
      LSApplicationQueriesSchemes: ['tel', 'sms'],
    },
    // The HealthKit entitlement itself is added by the @kingstinct/react-native-healthkit plugin below.
  },
  android: {
    package: APP_ID,
    adaptiveIcon: {
      backgroundColor: '#DCEDEB',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    permissions: [
      'android.permission.CALL_PHONE',
      'android.permission.BLUETOOTH_SCAN',
      'android.permission.BLUETOOTH_CONNECT',
      'android.permission.RECORD_AUDIO',
      'android.permission.CAMERA',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.VIBRATE',
    ],
    // Never ask for background location: the location is read only at the moment a text is sent.
    // Vera never needs these: no background location, and no shared storage (media stays in memory).
    blockedPermissions: [
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ],
  },
  web: {
    output: 'single',
    favicon: './assets/images/favicon.png',
  },
  plugins: [
    'expo-router',
    'expo-dev-client',
    [
      'expo-splash-screen',
      {
        backgroundColor: '#F4F7F6',
        image: './assets/images/splash-icon.png',
        imageWidth: 96,
      },
    ],
    // No Face ID prompt string: Vera's secure store never asks for biometrics.
    ['expo-secure-store', { faceIDPermission: false }],
    [
      'expo-audio',
      {
        microphonePermission: P.microphone,
        recordAudioAndroid: true,
        // Vera only records while it is open; no background audio of any kind.
        enableBackgroundRecording: false,
        enableBackgroundPlayback: false,
      },
    ],
    [
      'expo-camera',
      {
        cameraPermission: P.camera,
        microphonePermission: P.microphone,
        recordAudioAndroid: true,
        barcodeScannerEnabled: false,
      },
    ],
    [
      'expo-location',
      {
        locationWhenInUsePermission: P.location,
        // "While using the app" only: no "Always" location strings and no motion activity.
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        motionUsagePermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      },
    ],
    [
      'react-native-ble-plx',
      {
        // Foreground only for now (see docs/BLE_SPEC.md, "App in the background").
        isBackgroundEnabled: false,
        modes: [],
        bluetoothAlwaysPermission: P.bluetooth,
        // Vera never uses Bluetooth scans to work out where you are.
        neverForLocation: true,
      },
    ],
    [
      '@kingstinct/react-native-healthkit',
      {
        NSHealthShareUsageDescription: P.healthRead,
        // Vera only reads from Apple Health; it never writes.
        NSHealthUpdateUsageDescription: false,
        background: false,
      },
    ],
  ],
  experiments: {
    typedRoutes: false,
  },
  extra: {
    // Read at runtime through src/config.ts; EXPO_PUBLIC_* values are inlined by Metro too.
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8000',
    demoSafeMode: process.env.EXPO_PUBLIC_DEMO_SAFE_MODE ?? 'true',
  },
});
