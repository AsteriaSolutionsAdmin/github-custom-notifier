import { defineConfig } from 'wxt';
import react from '@vitejs/plugin-react';

// See https://wxt.dev/api/config.html
export default defineConfig({
  vite: () => ({
    plugins: [react()],
  }),
  entrypointsDir: './src/entrypoints',
  manifestVersion: 3,
  manifest: {
    name: 'GitHub Custom Notifier',
    short_name: 'GitHub Custom Notifier',
    description: 'Customize which GitHub Event to be notified.',
    homepage_url: 'https://github.com/qiweiii/github-custom-notifier',
    icons: {
      '16': 'icon/16.png',
      '32': 'icon/32.png',
      '48': 'icon/48.png',
      '64': 'icon/64.png',
      '96': 'icon/96.png',
      '128': 'icon/128.png',
    },
    permissions: ['alarms', 'storage', 'offscreen'],
    optional_permissions: ['notifications'],
    // Requested at runtime only when the user enables Telegram or the AI digest
    optional_host_permissions: [
      'https://api.telegram.org/*',
      'https://generativelanguage.googleapis.com/*',
      'https://api.anthropic.com/*',
    ],
    commands: {
      _execute_action: {
        suggested_key: { default: 'Alt+Shift+G', mac: 'Alt+Shift+G' },
        description: 'Open GitHub Custom Notifier',
      },
    },
    browser_action: {
      default_icon: 'icon/icon-toolbar.png',
    },
    web_accessible_resources: [
      {
        resources: ['bell.ogg'],
        matches: ['*://*/*'],
      },
    ],
    browser_specific_settings: {
      gecko: {
        id: '{5a5c41da-afc4-4154-adcd-335fe5250b9d}',
      },
    },
  },
});
