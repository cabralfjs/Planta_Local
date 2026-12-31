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
  camadasAtivasNomes: string[];
  activeLayers?: ActiveWmsLayer[];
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

function buildLegendGraphicUrl(layer: ActiveWmsLayer): string {
  if (layer.legendUrl) return layer.legendUrl;
  const u = new URL(layer.wmsUrl);
  u.searchParams.set('SERVICE', 'WMS');
  u.searchParams.set('VERSION', layer.version || '1.3.0');
  u.searchParams.set('REQUEST', 'GetLegendGraphic');
  u.searchParams.set('FORMAT', 'image/png');
  u.searchParams.set('LAYER', layer.layerName);
  return u.toString();
}

interface LoadedImage {
  dataUrl: string;
  width: number;
  height: number;
}

async function fetchLegendImage(
  url: string,
  useProxy: boolean,
): Promise<LoadedImage | null> {
  const tryLoad = (src: string) =>
    new Promise<LoadedImage | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = setTimeout(() => resolve(null), 10000);
      img.onload = () => {
        clearTimeout(timer);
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
      img.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      img.src = src;
    });

  if (useProxy) {
    const proxied = await tryLoad(buildProxyUrl(url));
    if (proxied) return proxied;
  }
  return tryLoad(url);
}

/**
 * Clones visible base map layers + either ALL active WMS layers or ONLY the specified single WMS layer,
 * plus the red parcel delimitation layer.
 */
async function cloneLayersForPage(
  liveMap: OLMap,
  parcelFeatures: Feature<Geometry>[],
  onlyLayer?: ActiveWmsLayer,
): Promise<BaseLayer[]> {
  const cloned: BaseLayer[] = [];
  const useProxy = await isWmsProxyAvailable();

  const addBaseLayer = (layer: BaseLayer) => {
    if (!layer.getVisible()) return;
    if (layer instanceof VectorLayer) return;

    if (layer instanceof TileLayer) {
      const source = layer.getSource();
      if (!source) return;

      // Skip WMS layers if we are building a dedicated single-layer page
      if (source instanceof TileWMS) {
        if (onlyLayer) return;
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
              opacity: layer.getOpacity(),
              visible: true,
            }),
          );
        }
        return;
      }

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

  // Add dedicated single WMS layer when emitting 1 page per layer
  if (onlyLayer) {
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
        opacity: onlyLayer.opacity,
        visible: true,
      }),
    );
  }

  // Official red parcel delimitation layer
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
  onlyLayer?: ActiveWmsLayer,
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

  const layers = await cloneLayersForPage(liveMap, parcelFeatures, onlyLayer);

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

/**
 * Draws the shared outer border, Legend box, and Carimbo Técnico so every map page
 * and the dedicated PDM Legend page share the EXACT same Portuguese technical layout.
 */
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
): { footY: number } {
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

  // Left Info Box
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.rect(margin, footY, legendW, footerHeight - 2);

  doc.setFillColor(241, 245, 249);
  doc.rect(margin, footY, legendW, 6, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  doc.text('LEGENDA E INFORMAÇÃO CARTOGRÁFICA', margin + 2, footY + 4.2);

  // Red Parcel symbol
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

  doc.text('Sistema de Referência: PT-TM06 / ETRS89 (EPSG:3763)', margin + 3, footY + 26);
  doc.text(
    `Fonte: ${meta.fonteCartografica || 'DGT / SNIT / Município'}`,
    margin + 3,
    footY + 30.5,
  );
  if (metrics) {
    doc.text(
      `Centroide (ETRS89): M = ${formatNumberPT(metrics.centroid3763[0])} m | P = ${formatNumberPT(metrics.centroid3763[1])} m`,
      margin + 3,
      footY + 35,
    );
  }

  // Right Carimbo Técnico Box
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.rect(carimboX, footY, carimboW, footerHeight - 2);

  // Dark banner
  doc.setFillColor(15, 23, 42);
  doc.rect(carimboX, footY, carimboW, 8.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(255, 255, 255);
  const bannerTitle = doc.splitTextToSize(pageTitle, carimboW - 45)[0] || pageTitle;
  doc.text(bannerTitle, carimboX + 3, footY + 5.6);

  doc.setFontSize(7.2);
  const rightBadge = isLegendPage
    ? `FOLHA ${pageNumber}/${totalPages}`
    : `ESCALA 1:${meta.escala.toLocaleString('pt-PT')}  |  FOLHA ${pageNumber}/${totalPages}`;
  doc.text(rightBadge, carimboX + carimboW - 3, footY + 5.6, { align: 'right' });

  // Carimbo rows
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(7);
  const colMid = carimboX + carimboW * 0.55;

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

  return { footY };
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
  // Map frame border
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.4);
  doc.rect(mapX, mapY, mapW, mapH);

  // ETRS89 / PT-TM06 Coordinate Grid & Margin Ticks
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

      // Left tick labels rotated 90° vertically so they fit cleanly inside the margin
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

  // North Arrow (Top-Right inside map)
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

  // Graphic Scale Bar (Bottom-Left inside map)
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
 * Generates a Portuguese Planta de Localização PDF (or PNG):
 * - Emits 1 page per active visible PDM/Condicionantes layer when `umaPaginaPorCamada` is true
 * - Adds a dedicated Legend page with the exact same frame & Carimbo Técnico layout when `incluirPaginaLegenda` is true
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

  // Build PNG export (single map image with all visible layers)
  if (outputMode === 'png') {
    const { canvas: mapCanvas } = await renderMapAtExactScale(
      liveMap,
      parcelFeatures,
      center3763,
      mapW,
      mapH,
      meta.escala,
    );
    const filenameBase = `planta-localizacao-${(meta.concelho || 'portugal').toLowerCase().replace(/\s+/g, '-')}-1-${meta.escala}`;
    const link = document.createElement('a');
    link.download = `${filenameBase}.png`;
    link.href = mapCanvas.toDataURL('image/png');
    link.click();
    return;
  }

  const mapPages: Array<{ title: string; subtitle: string; onlyLayer?: ActiveWmsLayer; layerNames: string[] }> =
    splitByLayer
      ? visibleLayers.map((layer) => ({
          title: meta.titulo || 'PLANTA DE LOCALIZAÇÃO',
          subtitle: `Camada: ${layer.title}`,
          onlyLayer: layer,
          layerNames: [layer.title],
        }))
      : [
          {
            title: meta.titulo || 'PLANTA DE LOCALIZAÇÃO',
            subtitle: meta.observacoes || meta.subtitulo,
            layerNames:
              visibleLayers.length > 0
                ? visibleLayers.map((l) => l.title)
                : meta.camadasAtivasNomes,
          },
        ];

  const totalPages = mapPages.length + (includeLegendPage ? 1 : 0);

  const doc = new jsPDF({
    orientation: meta.orientacao,
    unit: 'mm',
    format: meta.formato.toLowerCase() as 'a4' | 'a3',
  });

  // Render each map page
  for (let i = 0; i < mapPages.length; i++) {
    if (i > 0) {
      doc.addPage(meta.formato.toLowerCase() as 'a4' | 'a3', meta.orientacao);
    }
    const page = mapPages[i];
    const { canvas: mapCanvas, extent } = await renderMapAtExactScale(
      liveMap,
      parcelFeatures,
      center3763,
      mapW,
      mapH,
      meta.escala,
      page.onlyLayer,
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
      page.title,
      page.subtitle,
      page.layerNames,
      i + 1,
      totalPages,
      false,
    );
  }

  // Render dedicated PDM Legend page with EXACT same layout (outer border, main frame, Carimbo Técnico)
  if (includeLegendPage) {
    doc.addPage(meta.formato.toLowerCase() as 'a4' | 'a3', meta.orientacao);

    const frameX = margin;
    const frameY = margin;
    const frameW = paper.width - margin * 2;
    const frameH = paper.height - margin * 2 - footerHeight - 2;

    // White main frame background + border
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.4);
    doc.rect(frameX, frameY, frameW, frameH, 'FD');

    // Top section header bar inside frame
    doc.setFillColor(15, 23, 42);
    doc.rect(frameX, frameY, frameW, 9, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(255, 255, 255);
    doc.text(
      `LEGENDA DAS CAMADAS DO PDM — ${(meta.concelho || 'PORTUGAL').toUpperCase()}`,
      frameX + 4,
      frameY + 6,
    );

    const useProxy = await isWmsProxyAvailable();
    const loadedLegends = await Promise.all(
      visibleLayers.map(async (layer) => {
        const legendUrl = buildLegendGraphicUrl(layer);
        const img = await fetchLegendImage(legendUrl, useProxy);
        return { layer, img };
      }),
    );

    // Layout legend cards in balanced columns inside the frame
    const pad = 5;
    const contentTop = frameY + 13;
    const contentH = frameH - 17;
    const colCount = Math.min(Math.max(loadedLegends.length, 1), meta.orientacao === 'landscape' ? 3 : 2);
    const colGap = 5;
    const colW = (frameW - pad * 2 - colGap * (colCount - 1)) / colCount;
    const rowCount = Math.ceil(loadedLegends.length / colCount);
    const cardMaxH = (contentH - colGap * (rowCount - 1)) / Math.max(rowCount, 1);

    loadedLegends.forEach(({ layer, img }, idx) => {
      const col = idx % colCount;
      const row = Math.floor(idx / colCount);
      const cx = frameX + pad + col * (colW + colGap);
      const cy = contentTop + row * (cardMaxH + colGap);

      // Card border
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.25);
      doc.rect(cx, cy, colW, cardMaxH, 'FD');

      // Card title header
      doc.setFillColor(226, 232, 240);
      doc.rect(cx, cy, colW, 7, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(15, 23, 42);
      const cardTitle = doc.splitTextToSize(layer.title, colW - 4)[0] || layer.title;
      doc.text(cardTitle, cx + 2, cy + 4.8);

      const imgAreaX = cx + 2.5;
      const imgAreaY = cy + 9;
      const imgAreaW = colW - 5;
      const imgAreaH = cardMaxH - 11.5;

      if (img) {
        // Fit image proportionally inside card area (mm)
        const pxToMm = 25.4 / 96;
        let drawW = img.width * pxToMm;
        let drawH = img.height * pxToMm;
        const scaleFactor = Math.min(imgAreaW / drawW, imgAreaH / drawH, 1.4);
        drawW *= scaleFactor;
        drawH *= scaleFactor;
        doc.addImage(img.dataUrl, 'PNG', imgAreaX, imgAreaY, drawW, drawH);
      } else {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(6.8);
        doc.setTextColor(100, 116, 139);
        const msg = doc.splitTextToSize(
          `Legenda gráfica não disponibilizada pelo servidor WMS para a camada "${layer.layerName}".`,
          imgAreaW,
        );
        doc.text(msg, imgAreaX, imgAreaY + 5);
      }
    });

    drawSheetFrameAndCarimbo(
      doc,
      paper,
      margin,
      footerHeight,
      meta,
      metrics,
      `LEGENDA — ${meta.titulo || 'PLANTA DE LOCALIZAÇÃO'}`,
      'Legenda oficial obtida via WMS GetLegendGraphic',
      visibleLayers.map((l) => l.title),
      totalPages,
      totalPages,
      true,
    );
  }

  const filenameBase = `planta-localizacao-${(meta.concelho || 'portugal').toLowerCase().replace(/\s+/g, '-')}-1-${meta.escala}`;
  doc.save(`${filenameBase}.pdf`);
}
