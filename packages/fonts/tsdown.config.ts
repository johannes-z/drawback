import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts', 'src/assets.ts'],
  // Font files stay imports, so the consumer's bundler emits them as assets.
  external: [/\.woff2$/],
  format: ['esm'],
  dts: true,
  clean: true,
  deps: {
    onlyBundle: false,
  },
});
