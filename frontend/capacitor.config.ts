import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.streakup.app',
  appName: 'StreakUp',
  webDir: 'dist',
  server: {
    url: 'https://streakup-karo.vercel.app',
    androidScheme: 'https',
    allowNavigation: [
      'streakup-karo.vercel.app',
      'streak-up-henna.vercel.app',
      '*.vercel.app'
    ],
    clearCache: true
  }
};

export default config;
