import index from './index.html';
import { createDevUploadRoutes } from '../../scripts/dev-uploads';

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3001),
  development: { hmr: true, console: true },
  routes: {
    '/': index,
    ...createDevUploadRoutes(),
  },
  fetch: () => new Response('Not found', { status: 404 }),
});

console.log(`multiplayer dev server on ${server.url}`);
