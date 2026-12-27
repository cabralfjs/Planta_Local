import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Local Vite dev middleware that mirrors Cloudflare Worker `/api/wms-proxy`
 * so WMS GetCapabilities and GetMap requests work cleanly in `npm run dev`.
 */
function localWmsProxyPlugin(): Plugin {
  return {
    name: 'local-wms-proxy',
    configureServer(server) {
      server.middlewares.use('/api/health', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true, mode: 'vite-dev' }));
      });

      server.middlewares.use('/api/wms-proxy', async (req, res) => {
        try {
          const reqUrl = new URL(req.url || '', 'http://localhost');
          const target = reqUrl.searchParams.get('url');
          if (!target) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Missing url parameter' }));
            return;
          }
          const targetUrl = new URL(target);
          if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
            res.statusCode = 403;
            res.end('Forbidden protocol');
            return;
          }

          const upstream = await fetch(targetUrl.toString(), {
            headers: {
              'User-Agent': 'PlantasLocalizacaoPT/1.0 (Local-Dev-Proxy)',
            },
          });

          res.statusCode = upstream.status;
          const ct = upstream.headers.get('content-type');
          if (ct) res.setHeader('Content-Type', ct);
          res.setHeader('Access-Control-Allow-Origin', '*');

          const buf = Buffer.from(await upstream.arrayBuffer());
          res.end(buf);
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error: 'Upstream WMS fetch failed',
              detail: err instanceof Error ? err.message : String(err),
            }),
          );
        }
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), localWmsProxyPlugin()],
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
