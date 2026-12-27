/**
 * Cloudflare Worker entrypoint:
 * - Serves static SPA assets via `env.ASSETS`
 * - Proxies OGC WMS/WFS/ArcGIS REST requests at `/api/wms-proxy?url=...`
 *   to add CORS headers (enabling clean canvas/PDF export) and upgrade HTTP->HTTPS.
 */

export interface Env {
  ASSETS: {
    fetch: (request: Request) => Promise<Response>;
  };
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
};

function isAllowedTarget(url: URL): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host)
  ) {
    return false;
  }
  return true;
}

async function handleWmsProxy(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const reqUrl = new URL(request.url);
  const targetParam = reqUrl.searchParams.get('url');

  if (!targetParam) {
    return new Response(
      JSON.stringify({ error: 'Parâmetro "url" em falta.' }),
      {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      },
    );
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(targetParam);
  } catch {
    return new Response(
      JSON.stringify({ error: 'URL de destino inválido.' }),
      {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      },
    );
  }

  if (!isAllowedTarget(targetUrl)) {
    return new Response(
      JSON.stringify({ error: 'Destino não permitido pelo proxy.' }),
      {
        status: 403,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      },
    );
  }

  try {
    const upstream = await fetch(targetUrl.toString(), {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept:
          request.headers.get('Accept') ||
          'application/xml,text/xml,image/png,image/*,*/*;q=0.8',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(25000),
    });

    const headers = new Headers();
    const contentType = upstream.headers.get('Content-Type');
    if (contentType) headers.set('Content-Type', contentType);

    for (const [k, v] of Object.entries(CORS_HEADERS)) {
      headers.set(k, v);
    }

    if (upstream.ok && contentType && contentType.startsWith('image/')) {
      headers.set('Cache-Control', 'public, max-age=3600');
    } else if (upstream.ok && contentType && contentType.includes('xml')) {
      headers.set('Cache-Control', 'public, max-age=300');
    } else {
      headers.set('Cache-Control', 'no-store');
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === 'TimeoutError' || err.name === 'AbortError');
    const message = err instanceof Error ? err.message : 'Erro desconhecido';
    return new Response(
      JSON.stringify({
        error: isTimeout
          ? 'O servidor cartográfico municipal demorou demasiado tempo a responder (timeout).'
          : 'Falha ao contactar o servidor cartográfico remoto.',
        detail: message,
      }),
      {
        status: isTimeout ? 504 : 502,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      },
    );
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return new Response(
        JSON.stringify({ ok: true, service: 'plantas-localizacao-pt' }),
        {
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        },
      );
    }

    if (url.pathname === '/api/wms-proxy') {
      return handleWmsProxy(request);
    }

    return env.ASSETS.fetch(request);
  },
};
