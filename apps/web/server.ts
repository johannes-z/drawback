import index from './index.html';

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3005),
  development: { hmr: true, console: true },
  routes: { '/': index },
  fetch: () => new Response('Not found', { status: 404 }),
});

console.log('drawback dev server on ' + server.url);
