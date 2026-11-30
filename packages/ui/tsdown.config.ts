import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: { index: 'src/index.ts', 'locales/de': 'src/lib/locales/de.ts' },
  format: ['esm'],
  dts: true,
  clean: true,
  deps: {
    onlyBundle: false,
  },
});
