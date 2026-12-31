import { buildProxyUrl, isWmsProxyAvailable } from './wmsCapabilities';

export interface SnigWmsEntry {
  id: string;
  title: string;
  wmsUrl: string;
}

/**
 * Queries Portugal's official SNIG metadata catalog (GeoNetwork) via `/api/wms-proxy`
 * to automatically discover live WMS PDM URLs for any of the 308 municipalities.
 */
export async function searchSnigPdmWms(
  municipalityName: string,
): Promise<SnigWmsEntry[]> {
  const queryText = `PDM ${municipalityName}`;
  const snigJsonUrl = `https://snig.dgterritorio.gov.pt/rndg/srv/por/q?_content_type=json&any=${encodeURIComponent(queryText)}&fast=index&from=1&to=25`;

  const proxyAvailable = await isWmsProxyAvailable();
  const fetchUrl = proxyAvailable ? buildProxyUrl(snigJsonUrl) : snigJsonUrl;

  const res = await fetch(fetchUrl, {
    headers: { Accept: 'application/json, text/plain, */*' },
  });

  if (!res.ok) {
    throw new Error(`SNIG respondeu com estado ${res.status}.`);
  }

  const data = (await res.json()) as Record<string, unknown>;
  const metadataRaw = data?.metadata;
  const records: Record<string, unknown>[] = Array.isArray(metadataRaw)
    ? (metadataRaw as Record<string, unknown>[])
    : metadataRaw && typeof metadataRaw === 'object'
      ? [metadataRaw as Record<string, unknown>]
      : [];

  const seenUrls = new Set<string>();
  const results: SnigWmsEntry[] = [];

  for (const rec of records) {
    const titleField = rec.title ?? rec.defaultTitle;
    const title =
      typeof titleField === 'string'
        ? titleField.trim()
        : `PDM ${municipalityName}`;

    // GeoNetwork `link` entries are pipe-delimited: name|desc|url|protocol|mime
    const linkRaw = rec.link;
    const links: string[] = Array.isArray(linkRaw)
      ? linkRaw.filter((x): x is string => typeof x === 'string')
      : typeof linkRaw === 'string'
        ? [linkRaw]
        : [];

    for (const rawLink of links) {
      const parts = rawLink.split('|');
      const urlCandidate = (parts[2] || '').trim();
      const protocol = (parts[3] || '').toUpperCase();
      const mime = (parts[4] || '').toUpperCase();

      if (!urlCandidate.startsWith('http')) continue;

      const looksLikeWms =
        protocol.includes('WMS') ||
        mime.includes('WMS') ||
        /wms/i.test(urlCandidate);

      if (!looksLikeWms) continue;

      // Strip GetCapabilities / query noise so OpenLayers gets a clean base WMS URL
      let cleanUrl = urlCandidate;
      try {
        const u = new URL(urlCandidate);
        const toDelete: string[] = [];
        u.searchParams.forEach((_v, k) => {
          const lk = k.toLowerCase();
          if (
            lk === 'service' ||
            lk === 'request' ||
            lk === 'version' ||
            lk === 'layers' ||
            lk === 'format'
          ) {
            toDelete.push(k);
          }
        });
        toDelete.forEach((k) => u.searchParams.delete(k));
        cleanUrl = u.toString().replace(/\?$/, '');
      } catch {
        // Keep original URL if URL parsing fails
      }

      if (seenUrls.has(cleanUrl)) continue;
      seenUrls.add(cleanUrl);

      const desc = (parts[0] || parts[1] || '').trim();
      const label =
        desc && desc.length > 3 && !desc.startsWith('http')
          ? `${title} — ${desc}`
          : title;

      results.push({
        id: `snig-${results.length}-${cleanUrl.slice(-16)}`,
        title: label,
        wmsUrl: cleanUrl,
      });
    }
  }

  return results;
}
