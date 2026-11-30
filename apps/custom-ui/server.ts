import index from './index.html';
import { createDevUploadRoutes } from '../../scripts/dev-uploads';

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3003),
  development: { hmr: true, console: true },
  routes: {
    '/': index,
    ...createDevUploadRoutes(),
  },
  fetch: () => new Response('Not found', { status: 404 }),
});

console.log('custom-ui dev server on ' + server.url);
