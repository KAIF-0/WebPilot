import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'WebPilot',
    description: 'Local-first AI-powered browser agent for the current tab.',
    permissions: ['sidePanel', 'storage', 'activeTab', 'scripting', 'tabs'],
    action: {
      default_title: 'Open WebPilot',
    },
    side_panel: {
      default_path: 'sidepanel.html',
    },
  },
});
