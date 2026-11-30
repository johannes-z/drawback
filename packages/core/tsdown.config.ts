import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts', 'src/geometry/index.ts', 'src/grid/index.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  deps: {
    onlyBundle: false,
  },
});
