import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  // Change before your first store upload; it can never change afterwards.
  appId: 'app.unstuck.tasks',
  appName: 'Lilypip',
  webDir: 'dist',
  backgroundColor: '#f3efe7',
  ios: { contentInset: 'never' },
  android: { allowMixedContent: false },
  plugins: {
    // Android device checks: your Google Cloud project number (Play Console → App integrity). Read at `cap sync`.
    AppAttest: { cloudProjectNumber: process.env.GOOGLE_CLOUD_PROJECT_NUMBER ?? '' },
    SplashScreen: { launchShowDuration: 3000, launchAutoHide: true, backgroundColor: '#2f45ff', showSpinner: false },
  },
};

export default config;
