import { jsPDF } from 'jspdf';
import type OLMap from 'ol/Map';
import View from 'ol/View';
import OlMap from 'ol/Map';
import LayerGroup from 'ol/layer/Group';
import TileLayer from 'ol/layer/Tile';
import ImageLayer from 'ol/layer/Image';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import TileWMS from 'ol/source/TileWMS';
import ImageWMS from 'ol/source/ImageWMS';
import OSM from 'ol/source/OSM';
import XYZ from 'ol/source/XYZ';
import type BaseLayer from 'ol/layer/Base';
import Style from 'ol/style/Style';
import Stroke from 'ol/style/Stroke';
import Fill from 'ol/style/Fill';
import type Feature from 'ol/Feature';
import type Geometry from 'ol/geom/Geometry';
import type { ActiveWmsLayer } from '../components/MapWorkspace';
import { PORTUGAL_CRS, formatNumberPT, type ParcelMetrics } from './projections';
import { buildProxyUrl, isWmsProxyAvailable } from './wmsCapabilities';

export type PaperFormat = 'A4' | 'A3';
export type PaperOrientation = 'landscape' | 'portrait';
export type LegalScale = 500 | 1000 | 2000 | 5000 | 10000 | 25000;

export interface PlantaMetadata {
  titulo: string;
  subtitulo: string;
  requerente: string;
  localizacao: string;
  freguesia: string;
  concelho: string;
  artigoMatricial: string;
  descricaoPredial: string;
  processo: string;
  tecnico: string;
  dataEmissao: string;
  fonteCartografica: string;
  observacoes: string;
  escala: LegalScale;
  formato: PaperFormat;
  orientacao: PaperOrientation;
  mostrarGrelha: boolean;
  umaPaginaPorCamada?: boolean;
  incluirPaginaLegenda?: boolean;
  incluirOrtofotoSobPdm?: boolean;
  camadasAtivasNomes: string[];
  activeLayers?: ActiveWmsLayer[];
  logoDataUrl?: string;
  extraAttributes?: { key: string; value: string }[];
}

interface PaperDimensionsMm {
  width: number;
  height: number;
}

function getPaperMm(format: PaperFormat, orientation: PaperOrientation): PaperDimensionsMm {
  const base = format === 'A3' ? { w: 420, h: 297 } : { w: 297, h: 210 };
  return orientation === 'landscape'
    ? { width: base.w, height: base.h }
    : { width: base.h, height: base.w };
}

function getGridStepMeters(scale: LegalScale): number {
  switch (scale) {
    case 500:
      return 25;
    case 1000:
      return 50;
    case 2000:
      return 100;
    case 5000:
      return 250;
    case 10000:
      return 500;
    case 25000:
      return 1000;
  }
}

function getScaleBarTotalMeters(scale: LegalScale): number {
  switch (scale) {
    case 500:
      return 25;
    case 1000:
      return 50;
    case 2000:
      return 100;
    case 5000:
      return 250;
    case 10000:
      return 500;
    case 25000:
      return 1000;
  }
}

function resolvePageTitleForLayer(layer: ActiveWmsLayer, fallbackTitle: string): string {
  const txt = `${layer.title} ${layer.layerName} ${layer.wmsUrl}`.toLowerCase();

  if (
    /condicion|servid|restri[cç]|srup|\bran\b|\bren\b|ecolog|agr[ií]c|florest|risco|patrim|dom[ií]nio/.test(
      txt,
    )
  ) {
    return 'EXTRATO DA PLANTA DE CONDICIONANTES - PDM';
  }

  if (
    /ordenam|qualifica|uso.?do.?solo|classif|zonam|urban|r[uú]stic|\bcrus\b|\bcos\b/.test(
      txt,
    )
  ) {
    return 'EXTRATO DA PLANTA DE ORDENAMENTO - PDM';
  }

  return fallbackTitle || 'EXTRATO DO PDM';
}

function normalizeLegendKey(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function buildLegendCandidateUrls(layer: ActiveWmsLayer): string[] {
  const urls: string[] = [];

  try {
    const u0 = new URL(layer.wmsUrl);
    u0.searchParams.set('SERVICE', 'WMS');
    u0.searchParams.set('VERSION', '1.3.0');
    u0.searchParams.set('REQUEST', 'GetLegendGraphic');
    u0.searchParams.set('FORMAT', 'image/png');
    u0.searchParams.set('LAYER', layer.layerName);
    u0.searchParams.set(
      'LEGEND_OPTIONS',
      'forceLabels:on;fontAntiAliasing:true;fontSize:12',
    );
    urls.push(u0.toString());
  } catch {
    // ignore
  }

  if (layer.legendUrl) {
    urls.push(layer.legendUrl);
  }

  try {
    const u1 = new URL(layer.wmsUrl);
    u1.searchParams.set('SERVICE', 'WMS');
    u1.searchParams.set('VERSION', '1.3.0');
    u1.searchParams.set('REQUEST', 'GetLegendGraphic');
    u1.searchParams.set('FORMAT', 'image/png');
    u1.searchParams.set('LAYER', layer.layerName);
    u1.searchParams.set('SLD_VERSION', '1.1.0');
    urls.push(u1.toString());
  } catch {
    // ignore
  }

  try {
    const u3 = new URL(layer.wmsUrl);
    u3.searchParams.set('SERVICE', 'WMS');
    u3.searchParams.set('VERSION', '1.1.1');
    u3.searchParams.set('REQUEST', 'GetLegendGraphic');
    u3.searchParams.set('FORMAT', 'image/png');
    u3.searchParams.set('LAYER', layer.layerName);
    urls.push(u3.toString());
  } catch {
    // ignore
  }

  return Array.from(new Set(urls));
}

interface LoadedImage {
  dataUrl: string;
  width: number;
  height: number;
}

interface ArcGisLegendItem {
  label: string;
  imageData?: string;
  contentType?: string;
}

interface ResolvedLegend {
  image?: LoadedImage | null;
  arcGisItems?: ArcGisLegendItem[] | null;
  fallbackUrl?: string;
}

async function blobToLoadedImage(blob: Blob): Promise<LoadedImage | null> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    return await new Promise<LoadedImage | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth === 0 || img.naturalHeight === 0) {
          resolve(null);
          return;
        }
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0);
          resolve({
            dataUrl: canvas.toDataURL('image/png'),
            width: img.naturalWidth,
            height: img.naturalHeight,
          });
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function fetchImageUrl(url: string, useProxy: boolean): Promise<LoadedImage | null> {
  const targets = useProxy ? [buildProxyUrl(url), url] : [url];

  for (const target of targets) {
    try {
      const res = await fetch(target, {
        headers: { Accept: 'image/png,image/jpeg,image/*,*/*' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) continue;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/')) continue;
      const blob = await res.blob();
      if (blob.size === 0) continue;
      const loaded = await blobToLoadedImage(blob);
      if (loaded) return loaded;
    } catch {
      // try next candidate
    }
  }
  return null;
}

async function fetchArcGisRestLegend(
  layer: ActiveWmsLayer,
  useProxy: boolean,
): Promise<ArcGisLegendItem[] | null> {
  const match = /^(.*\/MapServer)(?:\/WMSServer)?/i.exec(layer.wmsUrl);
  if (!match) return null;

  const restLegendUrl = `${match[1]}/legend?f=json`;
  const target = useProxy ? buildProxyUrl(restLegendUrl) : restLegendUrl;

  try {
    const res = await fetch(target, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      layers?: Array<{
        layerId: number;
        layerName: string;
        legend?: Array<{
          label?: string;
          imageData?: string;
          contentType?: string;
        }>;
      }>;
    };
    if (!Array.isArray(json.layers) || json.layers.length === 0) return null;

    const lnameKey = normalizeLegendKey(layer.layerName);
    const ltitleKey = normalizeLegendKey(layer.title);

    const matchedLayer =
      json.layers.find((l) => {
        const key = normalizeLegendKey(l.layerName);
        return (
          String(l.layerId) === layer.layerName ||
          key === lnameKey ||
          key === ltitleKey
        );
      }) ||
      json.layers.find((l) => {
        const key = normalizeLegendKey(l.layerName);
        return (
          (key.length >= 4 && lnameKey.includes(key)) ||
          (lnameKey.length >= 4 && key.includes(lnameKey)) ||
          (key.length >= 4 && ltitleKey.includes(key)) ||
          (ltitleKey.length >= 4 && key.includes(ltitleKey))
        );
      }) ||
      json.layers[0];

    if (!matchedLayer?.legend || matchedLayer.legend.length === 0) return null;
    return matchedLayer.legend.map((item) => ({
      label: item.label || matchedLayer.layerName,
      imageData: item.imageData,
      contentType: item.contentType || 'image/png',
    }));
  } catch {
    return null;
  }
}

/**
 * Queries WMS GetFeatureInfo around the parcel centroid to extract the `LEGENDLINK`
 * attribute (used by many Portuguese municipal PDM and SNIT/DGT services).
 */
async function fetchLegendLinkFromFeatureInfo(
  layer: ActiveWmsLayer,
  center3763: [number, number],
  useProxy: boolean,
): Promise<string | null> {
  // Query a 1km x 1km window centered on the parcel (and fallback to 4km x 4km)
  // Prefer text/html and text/xml first because DGT GeoMedia WebMap (service.svc/get) supports them natively.
  const sizes = [500, 2000];
  const infoFormats = [
    'text/html',
    'application/vnd.ogc.gml',
    'text/xml',
    'application/json',
    'text/plain',
  ];

  for (const halfSize of sizes) {
    const minX = center3763[0] - halfSize;
    const minY = center3763[1] - halfSize;
    const maxX = center3763[0] + halfSize;
    const maxY = center3763[1] + halfSize;
    const bbox = `${minX},${minY},${maxX},${maxY}`;

    for (const version of ['1.3.0', '1.1.1'] as const) {
      for (const infoFormat of infoFormats) {
        try {
          const u = new URL(layer.wmsUrl);
          u.searchParams.set('SERVICE', 'WMS');
          u.searchParams.set('VERSION', version);
          u.searchParams.set('REQUEST', 'GetFeatureInfo');
          u.searchParams.set('LAYERS', layer.layerName);
          u.searchParams.set('QUERY_LAYERS', layer.layerName);
          if (version === '1.3.0') {
            u.searchParams.set('CRS', 'EPSG:3763');
            u.searchParams.set('I', '50');
            u.searchParams.set('J', '50');
          } else {
            u.searchParams.set('SRS', 'EPSG:3763');
            u.searchParams.set('X', '50');
            u.searchParams.set('Y', '50');
          }
          u.searchParams.set('BBOX', bbox);
          u.searchParams.set('WIDTH', '101');
          u.searchParams.set('HEIGHT', '101');
          u.searchParams.set('INFO_FORMAT', infoFormat);
          u.searchParams.set('FEATURE_COUNT', '10');

          const rawUrl = u.toString();
          const target = useProxy ? buildProxyUrl(rawUrl) : rawUrl;
          const res = await fetch(target, { signal: AbortSignal.timeout(7000) });
          if (!res.ok) continue;

          const text = await res.text();
          if (!/legend\s*_?link|legendurl/i.test(text)) continue;

          // Universal matcher: works for HTML tables (`<td>LEGENDLINK</td><td><a href="https://...">`),
          // JSON (`"LEGENDLINK": "https://..."`), XML/GML (`<LEGENDLINK>http://...</LEGENDLINK>`),
          // and plain text (`LEGENDLINK = http://...`).
          const cleaned = text.replace(/\\\//g, '/').replace(/&amp;/g, '&');
          const universalMatch =
            /(?:legend\s*_?link|legendurl)[\s\S]{0,250}?(https?:\/\/[^\s"'<>\\]+)/i.exec(
              cleaned,
            );
          if (universalMatch?.[1]) {
            return universalMatch[1].trim();
          }
        } catch {
          // try next format/version
        }
      }
    }
  }

  return null;
}

async function resolveLayerLegend(
  layer: ActiveWmsLayer,
  useProxy: boolean,
  center3763?: [number, number],
): Promise<ResolvedLegend> {
  const candidates = buildLegendCandidateUrls(layer);
  let fallbackUrl = layer.legendUrl || candidates[0];

  // 1) Try extracting official LEGENDLINK directly from WMS GetFeatureInfo attributes
  if (center3763) {
    const legendLink = await fetchLegendLinkFromFeatureInfo(layer, center3763, useProxy);
    if (legendLink) {
      fallbackUrl = legendLink;
      const linkImg = await fetchImageUrl(legendLink, useProxy);
      if (linkImg) {
        return { image: linkImg, fallbackUrl: legendLink };
      }
    }
  }

  // 2) For ArcGIS Server WMS, REST legend?f=json is much more reliable than GetLegendGraphic
  if (/\/MapServer/i.test(layer.wmsUrl)) {
    const arcGisItems = await fetchArcGisRestLegend(layer, useProxy);
    if (arcGisItems && arcGisItems.length > 0) {
      return { arcGisItems, fallbackUrl };
    }
  }

  // 3) Standard WMS GetLegendGraphic candidates
  let smallFallback: LoadedImage | null = null;
  for (const url of candidates) {
    const img = await fetchImageUrl(url, useProxy);
    if (!img) continue;
    if (img.width >= 24 || img.height >= 24) {
      return { image: img, fallbackUrl: url };
    }
    if (!smallFallback) smallFallback = img;
  }

  // 4) ArcGIS REST fallback for non-standard paths
  const arcGisItems = await fetchArcGisRestLegend(layer, useProxy);
  if (arcGisItems && arcGisItems.length > 0) {
    return { arcGisItems, fallbackUrl };
  }

  if (smallFallback) {
    return { image: smallFallback, fallbackUrl };
  }

  return { fallbackUrl };
}

async function cloneLayersForPage(
  liveMap: OLMap,
  parcelFeatures: Feature<Geometry>[],
  mode: 'base-only' | 'single' | 'all',
  onlyLayer?: ActiveWmsLayer,
  includeBaseUnderPdm = false,
): Promise<BaseLayer[]> {
  const cloned: BaseLayer[] = [];
  const useProxy = await isWmsProxyAvailable();
  const shouldIncludeBase = mode === 'base-only' || includeBaseUnderPdm;

  const addBaseLayer = (layer: BaseLayer) => {
    if (!layer.getVisible()) return;
    if (layer instanceof VectorLayer) return;

    if (layer instanceof TileLayer) {
      const source = layer.getSource();
      if (!source) return;

      if (source instanceof TileWMS) {
        if (mode !== 'all') return;
        const urls = source.getUrls();
        const wmsUrl = urls && urls.length > 0 ? urls[0] : undefined;
        const params = source.getParams();
        if (wmsUrl) {
          cloned.push(
            new ImageLayer({
              source: new ImageWMS({
                url: wmsUrl,
                params: {
                  LAYERS: params.LAYERS,
                  VERSION: params.VERSION || '1.3.0',
                  FORMAT: 'image/png',
                  TRANSPARENT: true,
                },
                projection: source.getProjection() || PORTUGAL_CRS,
                crossOrigin: 'anonymous',
                imageLoadFunction: (image, src) => {
                  const img = image.getImage() as HTMLImageElement;
                  img.crossOrigin = 'anonymous';
                  img.src = useProxy ? buildProxyUrl(src) : src;
                },
              }),
              opacity: shouldIncludeBase ? layer.getOpacity() : 1,
              visible: true,
            }),
          );
        }
        return;
      }

      if (!shouldIncludeBase) return;

      if (source instanceof OSM) {
        cloned.push(
          new TileLayer({
            source: new OSM({ crossOrigin: 'anonymous' }),
            opacity: layer.getOpacity(),
            visible: true,
          }),
        );
        return;
      }

      if (source instanceof XYZ) {
        const urls = source.getUrls();
        cloned.push(
          new TileLayer({
            source: new XYZ({
              url: urls && urls.length > 0 ? urls[0] : undefined,
              crossOrigin: 'anonymous',
            }),
            opacity: layer.getOpacity(),
            visible: true,
          }),
        );
        return;
      }

      cloned.push(
        new TileLayer({
          source,
          opacity: layer.getOpacity(),
          visible: true,
        }),
      );
    } else if (layer instanceof LayerGroup) {
      layer.getLayers().forEach((sub) => addBaseLayer(sub));
    }
  };

  liveMap.getLayers().forEach((layer) => addBaseLayer(layer));

  if (mode === 'single' && onlyLayer) {
    cloned.push(
      new ImageLayer({
        source: new ImageWMS({
          url: onlyLayer.wmsUrl,
          params: {
            LAYERS: onlyLayer.layerName,
            VERSION: onlyLayer.version || '1.3.0',
            FORMAT: 'image/png',
            TRANSPARENT: true,
          },
          projection: onlyLayer.crs || PORTUGAL_CRS,
          crossOrigin: 'anonymous',
          imageLoadFunction: (image, src) => {
            const img = image.getImage() as HTMLImageElement;
            img.crossOrigin = 'anonymous';
            img.src = useProxy ? buildProxyUrl(src) : src;
          },
        }),
        opacity: shouldIncludeBase ? onlyLayer.opacity : 1,
        visible: true,
      }),
    );
  }

  const vectorSource = new VectorSource({
    features: parcelFeatures.map((f) => f.clone()),
  });

  cloned.push(
    new VectorLayer({
      source: vectorSource,
      style: new Style({
        stroke: new Stroke({ color: '#dc2626', width: 3 }),
        fill: new Fill({ color: 'rgba(220, 38, 38, 0.14)' }),
      }),
    }),
  );

  return cloned;
}

async function renderMapAtExactScale(
  liveMap: OLMap,
  parcelFeatures: Feature<Geometry>[],
  center3763: [number, number],
  mapWidthMm: number,
  mapHeightMm: number,
  scale: LegalScale,
  mode: 'base-only' | 'single' | 'all',
  onlyLayer?: ActiveWmsLayer,
  includeBaseUnderPdm = false,
  dpi = 180,
): Promise<{ canvas: HTMLCanvasElement; extent: [number, number, number, number] }> {
  const pxPerMm = dpi / 25.4;
  const widthPx = Math.round(mapWidthMm * pxPerMm);
  const heightPx = Math.round(mapHeightMm * pxPerMm);

  const groundWidthMeters = (mapWidthMm / 1000) * scale;
  const resolution = groundWidthMeters / widthPx;

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-10000px';
  container.style.top = '-10000px';
  container.style.width = `${widthPx}px`;
  container.style.height = `${heightPx}px`;
  document.body.appendChild(container);

  const layers = await cloneLayersForPage(
    liveMap,
    parcelFeatures,
    mode,
    onlyLayer,
    includeBaseUnderPdm,
  );

  const offscreenMap = new OlMap({
    target: container,
    layers,
    controls: [],
    interactions: [],
    view: new View({
      projection: PORTUGAL_CRS,
      center: center3763,
      resolution,
    }),
  });

  try {
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      offscreenMap.once('rendercomplete', () => {
        setTimeout(done, 150);
      });
      setTimeout(done, 10000);
    });

    const outCanvas = document.createElement('canvas');
    outCanvas.width = widthPx;
    outCanvas.height = heightPx;
    const ctx = outCanvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, widthPx, heightPx);

    const canvases = container.querySelectorAll('canvas');
    canvases.forEach((c) => {
      if (c.width > 0 && c.height > 0) {
        const opacity = c.parentElement?.style.opacity
          ? Number(c.parentElement.style.opacity)
          : 1;
        ctx.save();
        ctx.globalAlpha = Number.isNaN(opacity) ? 1 : opacity;
        const transform = c.style.transform;
        const match = /^matrix\(([^)]+)\)$/.exec(transform);
        if (match) {
          const matrix = match[1].split(',').map(Number);
          ctx.setTransform(
            matrix[0],
            matrix[1],
            matrix[2],
            matrix[3],
            matrix[4],
            matrix[5],
          );
        }
        ctx.drawImage(c, 0, 0);
        ctx.restore();
      }
    });

    const extent = offscreenMap.getView().calculateExtent([widthPx, heightPx]) as [
      number,
      number,
      number,
      number,
    ];
    return { canvas: outCanvas, extent };
  } finally {
    offscreenMap.setTarget(undefined);
    document.body.removeChild(container);
  }
}

function drawSheetFrameAndCarimbo(
  doc: jsPDF,
  paper: PaperDimensionsMm,
  margin: number,
  footerHeight: number,
  meta: PlantaMetadata,
  metrics: ParcelMetrics | null,
  pageTitle: string,
  pageSubtitle: string,
  pageLayerNames: string[],
  pageNumber: number,
  totalPages: number,
  isLegendPage = false,
): void {
  const mapY = margin + 7;
  const mapH = paper.height - margin * 2 - footerHeight - 9;
  const footY = mapY + mapH + 3;

  // Outer sheet border
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.5);
  doc.rect(
    margin - 2,
    margin - 2,
    paper.width - (margin - 2) * 2,
    paper.height - (margin - 2) * 2,
  );

  // Footer: Legenda / Info (Left) + Carimbo Técnico (Right)
  const legendW = paper.width * 0.34;
  const carimboX = margin + legendW + 3;
  const carimboW = paper.width - margin - carimboX;

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.rect(margin, footY, legendW, footerHeight - 2);

  doc.setFillColor(241, 245, 249);
  doc.rect(margin, footY, legendW, 6, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  doc.text('LEGENDA E INFORMAÇÃO CARTOGRÁFICA', margin + 2, footY + 4.2);

  doc.setDrawColor(220, 38, 38);
  doc.setFillColor(254, 202, 202);
  doc.setLineWidth(0.6);
  doc.rect(margin + 3, footY + 8.5, 6, 3.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(15, 23, 42);
  doc.text('Delimitação da Parcela / Prédio', margin + 11, footY + 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(51, 65, 85);

  const layersLabel =
    pageLayerNames.length > 0
      ? `Camadas PDM/SIG: ${pageLayerNames.join(', ')}`
      : 'Camadas PDM/SIG: Cartografia Base';
  const wrappedLayers = doc.splitTextToSize(layersLabel, legendW - 6);
  doc.text(wrappedLayers.slice(0, 2), margin + 3, footY + 16.5);

  doc.text('Sistema de Referência: PT-TM06 / ETRS89 (EPSG:3763)', margin + 3, footY + 23.5);
  doc.text(
    `Fonte: ${meta.fonteCartografica || 'DGT / SNIT / Município'}`,
    margin + 3,
    footY + 27.5,
  );
  if (metrics) {
    doc.text(
      `Centroide (ETRS89): M = ${formatNumberPT(metrics.centroid3763[0])} m | P = ${formatNumberPT(metrics.centroid3763[1])} m`,
      margin + 3,
      footY + 31.5,
    );
  }
  if (meta.extraAttributes && meta.extraAttributes.length > 0) {
    const summary = meta.extraAttributes
      .slice(0, 4)
      .map((a) => `${a.key}: ${a.value}`)
      .join(' | ');
    const wrappedExtra = doc.splitTextToSize(summary, legendW - 6);
    doc.setFontSize(5.8);
    doc.setTextColor(71, 85, 105);
    doc.text(wrappedExtra.slice(0, 2), margin + 3, footY + 35.5);
    doc.setFontSize(6.5);
    doc.setTextColor(51, 65, 85);
  }

  // Right Carimbo Técnico Box
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.rect(carimboX, footY, carimboW, footerHeight - 2);

  doc.setFillColor(15, 23, 42);
  doc.rect(carimboX, footY, carimboW, 8.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(255, 255, 255);
  const bannerTitle = doc.splitTextToSize(pageTitle, carimboW - 50)[0] || pageTitle;
  doc.text(bannerTitle, carimboX + 3, footY + 5.6);

  doc.setFontSize(7.2);
  const rightBadge = isLegendPage
    ? `FOLHA ${pageNumber}/${totalPages}`
    : `ESCALA 1:${meta.escala.toLocaleString('pt-PT')}  |  FOLHA ${pageNumber}/${totalPages}`;
  doc.text(rightBadge, carimboX + carimboW - 3, footY + 5.6, { align: 'right' });

  // Optional custom Logo box on right side of Carimbo
  const logoReserveW = meta.logoDataUrl ? 28 : 0;
  if (meta.logoDataUrl) {
    const lx = carimboX + carimboW - 26;
    const ly = footY + 11;
    const lw = 23;
    const lh = 26;
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.rect(lx, ly, lw, lh, 'S');
    try {
      const fmt = meta.logoDataUrl.includes('image/jpeg') ? 'JPEG' : 'PNG';
      doc.addImage(meta.logoDataUrl, fmt, lx + 1, ly + 1, lw - 2, lh - 2, undefined, 'FAST');
    } catch {
      // ignore invalid logo image
    }
  }

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(7);
  const innerCarimboW = carimboW - logoReserveW;
  const colMid = carimboX + innerCarimboW * 0.55;

  const row1Y = footY + 13;
  doc.setFont('helvetica', 'bold');
  doc.text('Requerente:', carimboX + 2.5, row1Y);
  doc.setFont('helvetica', 'normal');
  doc.text(meta.requerente || '—', carimboX + 19, row1Y);

  doc.setFont('helvetica', 'bold');
  doc.text('Concelho:', colMid, row1Y);
  doc.setFont('helvetica', 'normal');
  doc.text(meta.concelho || '—', colMid + 15, row1Y);

  const row2Y = footY + 18.5;
  doc.setFont('helvetica', 'bold');
  doc.text('Localização:', carimboX + 2.5, row2Y);
  doc.setFont('helvetica', 'normal');
  doc.text(meta.localizacao || '—', carimboX + 19, row2Y);

  doc.setFont('helvetica', 'bold');
  doc.text('Freguesia:', colMid, row2Y);
  doc.setFont('helvetica', 'normal');
  doc.text(meta.freguesia || '—', colMid + 15, row2Y);

  const row3Y = footY + 24;
  doc.setFont('helvetica', 'bold');
  doc.text('Artigo / CRP:', carimboX + 2.5, row3Y);
  doc.setFont('helvetica', 'normal');
  const artText = [meta.artigoMatricial, meta.descricaoPredial]
    .filter(Boolean)
    .join(' | ');
  doc.text(artText || '—', carimboX + 19, row3Y);

  doc.setFont('helvetica', 'bold');
  doc.text('Área / Perím.:', colMid, row3Y);
  doc.setFont('helvetica', 'normal');
  const areaTxt = metrics
    ? `${formatNumberPT(metrics.areaM2)} m² (${formatNumberPT(metrics.areaHa, 4)} ha) | ${formatNumberPT(metrics.perimeterM)} m`
    : '—';
  doc.text(areaTxt, colMid + 18, row3Y);

  const row4Y = footY + 29.5;
  doc.setFont('helvetica', 'bold');
  doc.text('Técnico:', carimboX + 2.5, row4Y);
  doc.setFont('helvetica', 'normal');
  doc.text(meta.tecnico || '—', carimboX + 19, row4Y);

  doc.setFont('helvetica', 'bold');
  doc.text('Processo:', colMid, row4Y);
  doc.setFont('helvetica', 'normal');
  doc.text(meta.processo || '—', colMid + 15, row4Y);

  const row5Y = footY + 35;
  doc.setFont('helvetica', 'bold');
  doc.text('Obs.:', carimboX + 2.5, row5Y);
  doc.setFont('helvetica', 'normal');
  const obsShort = doc.splitTextToSize(
    pageSubtitle || meta.observacoes || meta.subtitulo || 'Emitido conforme Portaria n.º 71-A/2024',
    colMid - carimboX - 22,
  )[0];
  doc.text(obsShort || '—', carimboX + 19, row5Y);

  doc.setFont('helvetica', 'bold');
  doc.text('Data:', colMid, row5Y);
  doc.setFont('helvetica', 'normal');
  doc.text(meta.dataEmissao, colMid + 15, row5Y);
}

function drawMapDecorations(
  doc: jsPDF,
  mapX: number,
  mapY: number,
  mapW: number,
  mapH: number,
  extent: [number, number, number, number],
  meta: PlantaMetadata,
): void {
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.4);
  doc.rect(mapX, mapY, mapW, mapH);

  if (meta.mostrarGrelha) {
    const step = getGridStepMeters(meta.escala);
    const [minX, minY, maxX, maxY] = extent;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(51, 65, 85);

    const startX = Math.ceil(minX / step) * step;
    for (let x = startX; x <= maxX; x += step) {
      const ratio = (x - minX) / (maxX - minX);
      const px = mapX + ratio * mapW;

      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.12);
      doc.line(px, mapY, px, mapY + mapH);

      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.3);
      doc.line(px, mapY - 1.5, px, mapY);
      if (px > mapX + 6 && px < mapX + mapW - 6) {
        doc.text(`${Math.round(x)}`, px, mapY - 2.2, { align: 'center' });
      }
    }

    const startY = Math.ceil(minY / step) * step;
    for (let y = startY; y <= maxY; y += step) {
      const ratio = (maxY - y) / (maxY - minY);
      const py = mapY + ratio * mapH;

      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.12);
      doc.line(mapX, py, mapX + mapW, py);

      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.3);
      doc.line(mapX - 1.5, py, mapX, py);
      if (py > mapY + 8 && py < mapY + mapH - 8) {
        doc.text(`${Math.round(y)}`, mapX - 3.2, py, {
          align: 'center',
          angle: 90,
        });
      }
    }
  }

  // North Arrow
  const naX = mapX + mapW - 10;
  const naY = mapY + 12;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.3);
  doc.circle(naX, naY, 6.5, 'FD');

  doc.setFillColor(15, 23, 42);
  doc.triangle(naX, naY - 4.8, naX - 2.2, naY + 2.5, naX, naY + 0.8, 'F');
  doc.setDrawColor(15, 23, 42);
  doc.triangle(naX, naY - 4.8, naX + 2.2, naY + 2.5, naX, naY + 0.8, 'S');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  doc.text('N', naX, naY + 5.2, { align: 'center' });

  // Graphic Scale Bar
  const barMeters = getScaleBarTotalMeters(meta.escala);
  const barWidthMm = (barMeters * 1000) / meta.escala;
  const sbX = mapX + 5;
  const sbY = mapY + mapH - 9;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.25);
  doc.rect(sbX - 2, sbY - 4.5, barWidthMm + 14, 10.5, 'FD');

  const segments = 4;
  const segW = barWidthMm / segments;
  for (let s = 0; s < segments; s++) {
    doc.setFillColor(s % 2 === 0 ? 15 : 255, s % 2 === 0 ? 23 : 255, s % 2 === 0 ? 42 : 255);
    doc.rect(sbX + s * segW, sbY, segW, 2, 'FD');
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Escala 1:${meta.escala.toLocaleString('pt-PT')}`, sbX, sbY - 1.5);
  doc.setFont('helvetica', 'normal');
  doc.text('0', sbX, sbY + 4.5, { align: 'center' });
  doc.text(`${barMeters / 2} m`, sbX + barWidthMm / 2, sbY + 4.5, { align: 'center' });
  doc.text(`${barMeters} m`, sbX + barWidthMm, sbY + 4.5, { align: 'center' });
}

/**
 * Slices a very tall vertical legend image into `sliceCount` horizontal bands
 * so it can be placed side-by-side in wide columns and remain large and legible.
 */
async function sliceImageIntoColumns(
  dataUrl: string,
  width: number,
  height: number,
  sliceCount: number,
): Promise<Array<{ dataUrl: string; width: number; height: number }>> {
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = dataUrl;
  });
  if (!img) return [{ dataUrl, width, height }];

  const slices: Array<{ dataUrl: string; width: number; height: number }> = [];
  const bandHeight = height / sliceCount;
  // Small vertical overlap (1.5% of a band) prevents cutting text lines in half
  const overlap = Math.min(18, Math.round(bandHeight * 0.015));

  for (let i = 0; i < sliceCount; i++) {
    const sy = Math.max(0, Math.floor(i * bandHeight - (i > 0 ? overlap : 0)));
    const ey = Math.min(height, Math.ceil((i + 1) * bandHeight + (i < sliceCount - 1 ? overlap : 0)));
    const sh = Math.max(1, ey - sy);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, sh);
    ctx.drawImage(img, 0, sy, width, sh, 0, 0, width, sh);

    slices.push({
      dataUrl: canvas.toDataURL('image/png'),
      width,
      height: sh,
    });
  }

  return slices.length > 0 ? slices : [{ dataUrl, width, height }];
}

function renderSingleLayerLegendPage(
  doc: jsPDF,
  paper: PaperDimensionsMm,
  margin: number,
  footerHeight: number,
  meta: PlantaMetadata,
  metrics: ParcelMetrics | null,
  layer: ActiveWmsLayer,
  legend: ResolvedLegend,
  parentTitle: string,
  pageNumber: number,
  totalPages: number,
  preSlicedColumns?: Array<{ dataUrl: string; width: number; height: number }>,
): void {
  const frameX = margin;
  const frameY = margin;
  const frameW = paper.width - margin * 2;
  const frameH = paper.height - margin * 2 - footerHeight - 2;

  // Clean pure white background inside frame
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.4);
  doc.rect(frameX, frameY, frameW, frameH, 'FD');

  // Top dark header strip
  doc.setFillColor(15, 23, 42);
  doc.rect(frameX, frameY, frameW, 9, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(255, 255, 255);
  const headerTxt = doc.splitTextToSize(`LEGENDA — ${layer.title}`, frameW - 8)[0];
  doc.text(headerTxt, frameX + 4, frameY + 6);

  const areaX = frameX + 6;
  const areaY = frameY + 13;
  const areaW = frameW - 12;
  const areaH = frameH - 18;

  if (legend.image) {
    const isSmallSwatch = legend.image.width < 48 && legend.image.height < 48;
    if (isSmallSwatch) {
      // Render a crisp, structured technical legend table so a single-symbol WMS swatch looks clean
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.25);
      doc.rect(areaX, areaY, areaW, 8, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      doc.text('SÍMBOLO', areaX + 3, areaY + 5.2);
      doc.text('DESIGNAÇÃO DA CLASSE / CAMADA', areaX + 26, areaY + 5.2);

      // Row 1: WMS layer symbol
      const r1Y = areaY + 8;
      doc.setFillColor(255, 255, 255);
      doc.rect(areaX, r1Y, areaW, 16, 'FD');
      const swW = Math.min(14, Math.max(8, legend.image.width * 0.45));
      const swH = (legend.image.height / legend.image.width) * swW;
      doc.addImage(
        legend.image.dataUrl,
        'PNG',
        areaX + 4,
        r1Y + (16 - swH) / 2,
        swW,
        swH,
      );
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(layer.title, areaX + 26, r1Y + 7);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(100, 116, 139);
      doc.text(`Camada WMS: ${layer.layerName}`, areaX + 26, r1Y + 12);

      // Row 2: Red parcel symbol
      const r2Y = r1Y + 16;
      doc.setFillColor(255, 255, 255);
      doc.rect(areaX, r2Y, areaW, 12, 'FD');
      doc.setDrawColor(220, 38, 38);
      doc.setFillColor(254, 202, 202);
      doc.setLineWidth(0.6);
      doc.rect(areaX + 4, r2Y + 3.5, 12, 5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(15, 23, 42);
      doc.text('Delimitação da Parcela / Prédio', areaX + 26, r2Y + 7.2);

      // Technical footnote with legend URL / source
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(71, 85, 105);
      doc.text(
        `Nota: O servidor WMS forneceu um símbolo único (${legend.image.width}×${legend.image.height} px) para esta camada.`,
        areaX,
        r2Y + 20,
      );
      if (legend.fallbackUrl) {
        doc.setTextColor(37, 99, 235);
        const uLines = doc.splitTextToSize(`Fonte da legenda: ${legend.fallbackUrl}`, areaW);
        doc.text(uLines.slice(0, 2), areaX, r2Y + 25);
      }
    } else if (preSlicedColumns && preSlicedColumns.length > 1) {
      // Draw tall legend split cleanly into readable side-by-side columns across the page
      const cols = preSlicedColumns.length;
      const colGap = 5;
      const colW = (areaW - colGap * (cols - 1)) / cols;

      preSlicedColumns.forEach((slice, cIdx) => {
        const cx = areaX + cIdx * (colW + colGap);
        const scaleFactor = Math.min(colW / slice.width, areaH / slice.height);
        const drawW = slice.width * scaleFactor;
        const drawH = slice.height * scaleFactor;
        const offsetX = cx + (colW - drawW) / 2;

        doc.addImage(slice.dataUrl, 'PNG', offsetX, areaY, drawW, drawH);

        // Subtle separator line between columns
        if (cIdx < cols - 1) {
          const sepX = cx + colW + colGap / 2;
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.2);
          doc.line(sepX, areaY, sepX, areaY + areaH);
        }
      });
    } else {
      const pxToMm = 25.4 / 96;
      let drawW = legend.image.width * pxToMm;
      let drawH = legend.image.height * pxToMm;
      const scaleFactor = Math.min(areaW / drawW, areaH / drawH, 2.0);
      drawW *= scaleFactor;
      drawH *= scaleFactor;
      const offsetX = areaX + (areaW - drawW) / 2;
      doc.addImage(legend.image.dataUrl, 'PNG', offsetX, areaY, drawW, drawH);
    }
  } else if (legend.arcGisItems && legend.arcGisItems.length > 0) {
    // Flow ArcGIS REST legend items into 2 or 3 crisp columns across the full page
    const lineH = 6.2;
    const maxRowsPerCol = Math.max(1, Math.floor(areaH / lineH));
    const colCount = Math.min(
      Math.max(1, Math.ceil(legend.arcGisItems.length / maxRowsPerCol)),
      meta.orientacao === 'landscape' ? 3 : 2,
    );
    const colGap = 6;
    const colW = (areaW - colGap * (colCount - 1)) / colCount;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(30, 41, 59);

    const maxItems = maxRowsPerCol * colCount;
    legend.arcGisItems.slice(0, maxItems).forEach((item, idx) => {
      const col = Math.floor(idx / maxRowsPerCol);
      const row = idx % maxRowsPerCol;
      const ix = areaX + col * (colW + colGap);
      const iy = areaY + row * lineH;

      if (item.imageData) {
        try {
          const mime = item.contentType || 'image/png';
          const fmt = mime.includes('jpeg') ? 'JPEG' : 'PNG';
          doc.addImage(`data:${mime};base64,${item.imageData}`, fmt, ix, iy, 6, 4.2);
        } catch {
          doc.setDrawColor(148, 163, 184);
          doc.rect(ix, iy, 6, 4.2, 'S');
        }
      }
      const lbl = doc.splitTextToSize(item.label, colW - 8.5)[0] || item.label;
      doc.text(lbl, ix + 8.5, iy + 3.2);
    });
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    doc.text(
      `Legenda gráfica não disponibilizada automaticamente pelo servidor WMS`,
      areaX,
      areaY + 8,
    );
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Camada: ${layer.title} (${layer.layerName})`, areaX, areaY + 14);
    if (legend.fallbackUrl) {
      doc.text(`Endereço da legenda (LEGENDLINK / WMS GetLegendGraphic):`, areaX, areaY + 22);
      doc.setTextColor(37, 99, 235);
      const wrappedUrl = doc.splitTextToSize(legend.fallbackUrl, areaW);
      doc.text(wrappedUrl, areaX, areaY + 27);
    }
  }

  drawSheetFrameAndCarimbo(
    doc,
    paper,
    margin,
    footerHeight,
    meta,
    metrics,
    `LEGENDA — ${parentTitle}`,
    `Camada: ${layer.title}`,
    [layer.title],
    pageNumber,
    totalPages,
    true,
  );
}

/**
 * Generates a Portuguese Planta de Localização PDF (or PNG):
 * - ALWAYS emits Page 1 as `PLANTA DE LOCALIZAÇÃO` (base map + red parcel delimitation)
 * - For each active PDM layer: emits the map page immediately followed by its own dedicated Legend page!
 */
export async function generatePlantaPdf(
  liveMap: OLMap,
  parcelFeatures: Feature<Geometry>[],
  metrics: ParcelMetrics | null,
  meta: PlantaMetadata,
  outputMode: 'pdf' | 'png' = 'pdf',
): Promise<void> {
  const paper = getPaperMm(meta.formato, meta.orientacao);
  const margin = 10;
  const footerHeight = 42;

  const mapX = margin + 8;
  const mapY = margin + 7;
  const mapW = paper.width - margin * 2 - 8;
  const mapH = paper.height - margin * 2 - footerHeight - 9;

  const center3763: [number, number] = metrics
    ? metrics.centroid3763
    : (liveMap.getView().getCenter() as [number, number]) || [0, 0];

  const visibleLayers = (meta.activeLayers || []).filter((l) => l.visible);
  const splitByLayer = Boolean(meta.umaPaginaPorCamada) && visibleLayers.length > 0;
  const includeLegendPage =
    outputMode === 'pdf' &&
    Boolean(meta.incluirPaginaLegenda) &&
    visibleLayers.length > 0;

  if (outputMode === 'png') {
    const { canvas: mapCanvas } = await renderMapAtExactScale(
      liveMap,
      parcelFeatures,
      center3763,
      mapW,
      mapH,
      meta.escala,
      'all',
      undefined,
      Boolean(meta.incluirOrtofotoSobPdm),
    );
    const filenameBase = `planta-localizacao-${(meta.concelho || 'portugal').toLowerCase().replace(/\s+/g, '-')}-1-${meta.escala}`;
    const link = document.createElement('a');
    link.download = `${filenameBase}.png`;
    link.href = mapCanvas.toDataURL('image/png');
    link.click();
    return;
  }

  type SheetJob =
    | {
        kind: 'map';
        title: string;
        subtitle: string;
        mode: 'base-only' | 'single' | 'all';
        onlyLayer?: ActiveWmsLayer;
        layerNames: string[];
      }
    | {
        kind: 'legend';
        parentTitle: string;
        layer: ActiveWmsLayer;
      };

  // Build ordered list of pages:
  // 1) Always Page 1: PLANTA DE LOCALIZAÇÃO (base map + red parcel)
  const jobs: SheetJob[] = [
    {
      kind: 'map',
      title: 'PLANTA DE LOCALIZAÇÃO',
      subtitle: meta.observacoes || meta.subtitulo,
      mode: 'base-only',
      layerNames: [],
    },
  ];

  // 2) Interleave each PDM map page IMMEDIATELY followed by its own 1-page Legend
  if (splitByLayer) {
    for (const layer of visibleLayers) {
      const layerTitle = resolvePageTitleForLayer(layer, meta.titulo);
      jobs.push({
        kind: 'map',
        title: layerTitle,
        subtitle: `Camada: ${layer.title}`,
        mode: 'single',
        onlyLayer: layer,
        layerNames: [layer.title],
      });
      if (includeLegendPage) {
        jobs.push({
          kind: 'legend',
          parentTitle: layerTitle,
          layer,
        });
      }
    }
  } else if (visibleLayers.length > 0) {
    const combinedTitle = resolvePageTitleForLayer(visibleLayers[0], meta.titulo);
    jobs.push({
      kind: 'map',
      title: combinedTitle,
      subtitle: visibleLayers.map((l) => l.title).join(', '),
      mode: 'all',
      layerNames: visibleLayers.map((l) => l.title),
    });
    if (includeLegendPage) {
      for (const layer of visibleLayers) {
        jobs.push({
          kind: 'legend',
          parentTitle: resolvePageTitleForLayer(layer, meta.titulo),
          layer,
        });
      }
    }
  }

  const totalPages = jobs.length;

  // Pre-fetch legends in parallel if needed
  const useProxy = await isWmsProxyAvailable();
  const legendMap = new Map<string, ResolvedLegend>();
  if (includeLegendPage) {
    const fetched = await Promise.all(
      visibleLayers.map(async (layer) => ({
        uid: layer.uid,
        legend: await resolveLayerLegend(layer, useProxy, center3763),
      })),
    );
    fetched.forEach((f) => legendMap.set(f.uid, f.legend));
  }

  const doc = new jsPDF({
    orientation: meta.orientacao,
    unit: 'mm',
    format: meta.formato.toLowerCase() as 'a4' | 'a3',
  });

  for (let i = 0; i < jobs.length; i++) {
    if (i > 0) {
      doc.addPage(meta.formato.toLowerCase() as 'a4' | 'a3', meta.orientacao);
    }
    const job = jobs[i];
    const pageNum = i + 1;

    if (job.kind === 'map') {
      const { canvas: mapCanvas, extent } = await renderMapAtExactScale(
        liveMap,
        parcelFeatures,
        center3763,
        mapW,
        mapH,
        meta.escala,
        job.mode,
        job.onlyLayer,
        Boolean(meta.incluirOrtofotoSobPdm),
      );

      let mapDataUrl = '';
      try {
        mapDataUrl = mapCanvas.toDataURL('image/jpeg', 0.94);
      } catch {
        throw new Error(
          'Não foi possível exportar a imagem do mapa devido a restrições CORS de uma camada externa.',
        );
      }

      doc.addImage(mapDataUrl, 'JPEG', mapX, mapY, mapW, mapH);
      drawMapDecorations(doc, mapX, mapY, mapW, mapH, extent, meta);
      drawSheetFrameAndCarimbo(
        doc,
        paper,
        margin,
        footerHeight,
        meta,
        metrics,
        job.title,
        job.subtitle,
        job.layerNames,
        pageNum,
        totalPages,
        false,
      );
    } else {
      const legend = legendMap.get(job.layer.uid) || {};
      let slicedCols: Array<{ dataUrl: string; width: number; height: number }> | undefined;

      // If legend image is very tall & narrow (typical Portuguese PDM LEGENDLINK strip),
      // slice it automatically into 2–3 side-by-side columns so text is 2x–3x larger and readable.
      if (
        legend.image &&
        (legend.image.width >= 48 || legend.image.height >= 48)
      ) {
        const aspect = legend.image.height / legend.image.width;
        if (aspect > 1.45) {
          const areaW = paper.width - margin * 2 - 12;
          const areaH = paper.height - margin * 2 - footerHeight - 20;
          const targetColAspect = areaH / (areaW / 2);
          const idealCols = Math.ceil(aspect / Math.max(targetColAspect, 0.7));
          const maxCols = meta.orientacao === 'landscape' ? 3 : 2;
          const sliceCount = Math.min(maxCols, Math.max(2, idealCols));
          slicedCols = await sliceImageIntoColumns(
            legend.image.dataUrl,
            legend.image.width,
            legend.image.height,
            sliceCount,
          );
        }
      }

      renderSingleLayerLegendPage(
        doc,
        paper,
        margin,
        footerHeight,
        meta,
        metrics,
        job.layer,
        legend,
        job.parentTitle,
        pageNum,
        totalPages,
        slicedCols,
      );
    }
  }

  const filenameBase = `planta-localizacao-${(meta.concelho || 'portugal').toLowerCase().replace(/\s+/g, '-')}-1-${meta.escala}`;
  doc.save(`${filenameBase}.pdf`);
}
