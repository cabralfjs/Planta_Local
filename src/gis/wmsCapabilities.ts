export interface WmsLayerInfo {
  name: string;
  title: string;
  abstract?: string;
  crsList: string[];
  legendUrl?: string;
  bbox?: [number, number, number, number];
}

export interface WmsCapabilitiesResult {
  serviceTitle: string;
  version: string;
  layers: WmsLayerInfo[];
  rawUrl: string;
}

let proxyAvailableCache: boolean | null = null;

/**
 * Checks once whether `/api/wms-proxy` (Cloudflare Worker / Vite dev) is available.
 */
export async function isWmsProxyAvailable(): Promise<boolean> {
  if (proxyAvailableCache !== null) return proxyAvailableCache;
  try {
    const res = await fetch('/api/health', { method: 'GET' });
    const ct = res.headers.get('content-type') || '';
    proxyAvailableCache = res.ok && ct.includes('application/json');
  } catch {
    proxyAvailableCache = false;
  }
  return proxyAvailableCache;
}

export function buildProxyUrl(targetUrl: string): string {
  return `/api/wms-proxy?url=${encodeURIComponent(targetUrl)}`;
}

/**
 * Normalizes a base WMS URL and appends GetCapabilities parameters.
 */
export function buildCapabilitiesUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  const url = new URL(trimmed);
  if (!url.searchParams.has('service') && !url.searchParams.has('SERVICE')) {
    url.searchParams.set('service', 'WMS');
  }
  if (!url.searchParams.has('request') && !url.searchParams.has('REQUEST')) {
    url.searchParams.set('request', 'GetCapabilities');
  }
  return url.toString();
}

function getChildText(parent: Element, tagName: string): string | undefined {
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child.localName === tagName) {
      return child.textContent?.trim() || undefined;
    }
  }
  return undefined;
}

function collectLayerCrs(layerEl: Element, inherited: string[]): string[] {
  const set = new Set<string>(inherited);
  for (let i = 0; i < layerEl.children.length; i++) {
    const c = layerEl.children[i];
    if (c.localName === 'CRS' || c.localName === 'SRS') {
      const txt = c.textContent?.trim();
      if (txt) {
        txt.split(/\s+/).forEach((code) => set.add(code.toUpperCase()));
      }
    }
  }
  return Array.from(set);
}

function extractLegendUrl(layerEl: Element): string | undefined {
  for (let i = 0; i < layerEl.children.length; i++) {
    const c = layerEl.children[i];
    if (c.localName === 'Style') {
      for (let j = 0; j < c.children.length; j++) {
        const sc = c.children[j];
        if (sc.localName === 'LegendURL') {
          for (let k = 0; k < sc.children.length; k++) {
            const oc = sc.children[k];
            if (oc.localName === 'OnlineResource') {
              return (
                oc.getAttribute('xlink:href') ||
                oc.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
                oc.getAttribute('href') ||
                undefined
              );
            }
          }
        }
      }
    }
  }
  return undefined;
}

function extractLayersRecursive(
  el: Element,
  inheritedCrs: string[],
  out: WmsLayerInfo[],
): void {
  const crsList = collectLayerCrs(el, inheritedCrs);
  const name = getChildText(el, 'Name');
  const title = getChildText(el, 'Title');
  const abstract = getChildText(el, 'Abstract');
  const legendUrl = extractLegendUrl(el);

  if (name) {
    out.push({
      name,
      title: title || name,
      abstract,
      crsList,
      legendUrl,
    });
  }

  for (let i = 0; i < el.children.length; i++) {
    const child = el.children[i];
    if (child.localName === 'Layer') {
      extractLayersRecursive(child, crsList, out);
    }
  }
}

/**
 * Fetches and parses WMS GetCapabilities XML via the Cloudflare `/api/wms-proxy`.
 */
export async function fetchWmsCapabilities(
  baseUrl: string,
): Promise<WmsCapabilitiesResult> {
  const capUrl = buildCapabilitiesUrl(baseUrl);
  const proxyAvailable = await isWmsProxyAvailable();

  let response: Response;
  if (proxyAvailable) {
    response = await fetch(buildProxyUrl(capUrl));
    // If Cloudflare edge is blocked or timed out by municipal firewall, try direct browser fetch
    if (response.status === 502 || response.status === 504 || response.status === 524) {
      try {
        const direct = await fetch(capUrl);
        if (direct.ok) {
          response = direct;
        }
      } catch {
        // Keep original proxy error response
      }
    }
  } else {
    try {
      response = await fetch(capUrl);
    } catch {
      throw new Error(
        'O servidor SIG deste município bloqueia pedidos diretos do browser (CORS) ou utiliza HTTP simples.',
      );
    }
  }
  if (!response.ok) {
    if (response.status === 524 || response.status === 504) {
      throw new Error(
        `O servidor WMS do município não respondeu a tempo (estado ${response.status}). O servidor municipal pode estar temporariamente em baixo, a bloquear acessos externos ou com o URL alterado — confirme o URL atualizado no portal SNIG (snig.dgterritorio.gov.pt).`,
      );
    }
    throw new Error(
      `Servidor WMS respondeu com estado ${response.status} (${response.statusText})`,
    );
  }

  const xmlText = await response.text();
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');

  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error(
      'Resposta inválida do servidor WMS (XML GetCapabilities não reconhecido).',
    );
  }

  const root = doc.documentElement;
  const version = root.getAttribute('version') || '1.3.0';

  const serviceEl = Array.from(root.children).find(
    (c) => c.localName === 'Service',
  );
  const serviceTitle =
    (serviceEl && getChildText(serviceEl, 'Title')) || 'Serviço WMS';

  const capabilityEl = Array.from(root.children).find(
    (c) => c.localName === 'Capability',
  );

  const layers: WmsLayerInfo[] = [];
  if (capabilityEl) {
    for (let i = 0; i < capabilityEl.children.length; i++) {
      const child = capabilityEl.children[i];
      if (child.localName === 'Layer') {
        extractLayersRecursive(child, [], layers);
      }
    }
  }

  return {
    serviceTitle,
    version,
    layers,
    rawUrl: baseUrl,
  };
}
