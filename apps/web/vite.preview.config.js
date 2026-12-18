import {defineConfig} from 'vite';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const local = fileURLToPath(new URL('../../config/local/event.json', import.meta.url));
const previewHtml = fileURLToPath(new URL('./preview.html', import.meta.url));

// Dedicated local preview server config; never used for production builds.
export default defineConfig({
  base: '/',
  server: {
    host: '127.0.0.1',
    fs: {deny: ['**/.env*', '**/config/local/**', '**/.git/**', '**/*.{pem,key,crt}']},
  },
  plugins: [
    {
      name: 'aniver-local-preview',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use('/__local_event', async (req, res) => {
          res.setHeader('Cache-Control', 'no-store');
          if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) || !/^localhost(?::\d+)?$|^127\.0\.0\.1(?::\d+)?$|^\[::1\](?::\d+)?$/.test(req.headers.host ?? '')) {
            res.statusCode = 404;
            return res.end();
          }
          if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') {
            res.statusCode = 403;
            return res.end();
          }
          if (req.method !== 'GET') {
            res.statusCode = 405;
            return res.end();
          }
          try {
            const c = JSON.parse(await readFile(local, 'utf8'));
            const event = c.event ?? {};
            const projection = {
              title: String(event.title ?? 'Nossa celebração').slice(0, 150),
              honorees: (Array.isArray(event.honorees) ? event.honorees : []).slice(0, 2).map((h) => ({
                name: String(h.name ?? '').slice(0, 80),
                age: Number.isInteger(h.age) ? h.age : null,
              })),
              startsAt: typeof event.startsAt === 'string' ? event.startsAt : null,
            };
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(projection));
          } catch {
            res.statusCode = 404;
            res.end();
          }
        });

        server.middlewares.use(async (req, res, next) => {
          const url = (req.url || '/').split('?')[0];
          if (req.method === 'GET' && ['/', '/galeria', '/admin', '/admin/moderacao', '/tela', '/telao'].includes(url)) {
            const raw = await readFile(previewHtml, 'utf8');
            const html = await server.transformIndexHtml(req.url, raw);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(html);
          }
          next();
        });
      },
    },
  ],
});
