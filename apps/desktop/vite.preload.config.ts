import { defineConfig } from 'vite';
import { zodLocaleSideEffectsPlugin } from './zod-locale-side-effects';

export default defineConfig({
  define: { __CINDY_PRO__: JSON.stringify(process.env.CINDY_PRO === '1') },
  plugins: [zodLocaleSideEffectsPlugin()],
  build: {
    rollupOptions: {
      onwarn(warning, defaultHandler) {
        if (
          warning.code === 'EVAL' &&
          typeof warning.id === 'string' &&
          warning.id.replace(/\\/g, '/').includes('/gray-matter/lib/engines.js')
        ) {
          return;
        }
        defaultHandler(warning);
      },
    },
  },
});
