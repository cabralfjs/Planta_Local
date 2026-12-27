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
  camadasAtivasNomes: string[];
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

/**
 * Picks a clean grid interval in meters for EPSG:3763 based on the map scale.
 */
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

/**
 * Clones visible tile/image layers from the live map into an offscreen print map
 * so the live viewport isn't disrupted during export.
 */
async function cloneVisibleLayers(
  liveMap: OLMap,
  parcelFeatures: Feature<Geometry>[],
): Promise<BaseLayer[]> {
  const cloned: BaseLayer[] = [];
  const useProxy = await isWmsProxyAvailable();

  const cloneLayer = (layer: BaseLayer) => {
    if (!layer.getVisible()) return;
    if (layer instanceof VectorLayer) return;

    if (layer instanceof TileLayer) {
      const source = layer.getSource();
      if (!source) return;

      if (source instanceof TileWMS) {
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
      layer.getLayers().forEach((sub) => cloneLayer(sub));
    }
  };

  liveMap.getLayers().forEach((layer) => cloneLayer(layer));

  // Add the official red parcel delimitation layer
  const vectorSource = new VectorSource({
    features: parcelFeatures.map((f) => f.clone()),
  });

  const parcelLayer = new VectorLayer({
    source: vectorSource,
    style: new Style({
      stroke: new Stroke({
        color: '#dc2626',
        width: 3,
      }),
      fill: new Fill({
        color: 'rgba(220, 38, 38, 0.14)',
      }),
    }),
  });

  cloned.push(parcelLayer);
  return cloned;
}

/**
 * Renders the map viewport at the exact legal scale in EPSG:3763 onto an offscreen HTMLCanvasElement.
 */
async function renderMapAtExactScale(
  liveMap: OLMap,
  parcelFeatures: Feature<Geometry>[],
  center3763: [number, number],
  mapWidthMm: number,
  mapHeightMm: number,
  scale: LegalScale,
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

  const layers = await cloneVisibleLayers(liveMap, parcelFeatures);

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
        setTimeout(done, 120);
      });
      // Fallback timeout in case a slow municipal WMS hangs
      setTimeout(done, 8000);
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
 * Generates an official Portuguese Planta de Localização PDF (or PNG)
 * compliant with RJUE / Portaria n.º 71-A/2024 elements.
 */
export async function generatePlantaPdf(
  liveMap: OLMap,
  parcelFeatures: Feature<Geometry>[],
  metrics: ParcelMetrics | null,
  meta: PlantaMetadata,
  outputMode: 'pdf' | 'png' = 'pdf',
): Promise<void> {
  const paper = getPaperMm(meta.formato, meta.orientacao);
  const margin = 10; // mm
  const footerHeight = 42; // mm for Carimbo Técnico + Legenda

  const mapX = margin + 8; // 8mm on left for vertical Y coordinate labels
  const mapY = margin + 7; // 7mm on top for horizontal X coordinate labels
  const mapW = paper.width - margin * 2 - 8;
  const mapH = paper.height - margin * 2 - footerHeight - 9;

  const center3763: [number, number] = metrics
    ? metrics.centroid3763
    : (liveMap.getView().getCenter() as [number, number]) || [0, 0];

  const { canvas: mapCanvas, extent } = await renderMapAtExactScale(
    liveMap,
    parcelFeatures,
    center3763,
    mapW,
    mapH,
    meta.escala,
  );

  // Build PDF
  const doc = new jsPDF({
    orientation: meta.orientacao,
    unit: 'mm',
    format: meta.formato.toLowerCase() as 'a4' | 'a3',
  });

  // Outer sheet border
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.5);
  doc.rect(margin - 2, margin - 2, paper.width - (margin - 2) * 2, paper.height - (margin - 2) * 2);

  // Draw map image
  let mapDataUrl = '';
  try {
    mapDataUrl = mapCanvas.toDataURL('image/jpeg', 0.94);
  } catch {
    throw new Error(
      'Não foi possível exportar a imagem do mapa devido a restrições CORS de uma camada externa.',
    );
  }

  doc.addImage(mapDataUrl, 'JPEG', mapX, mapY, mapW, mapH);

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

      // Top & bottom tick labels
      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.3);
      doc.line(px, mapY - 1.5, px, mapY);
      doc.text(`${Math.round(x)}`, px, mapY - 2.2, { align: 'center' });
    }

    const startY = Math.ceil(minY / step) * step;
    for (let y = startY; y <= maxY; y += step) {
      const ratio = (maxY - y) / (maxY - minY);
      const py = mapY + ratio * mapH;

      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.12);
      doc.line(mapX, py, mapX + mapW, py);

      // Left tick labels (rotated 90° vertically so they fit cleanly inside the margin)
      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.3);
      doc.line(mapX - 1.5, py, mapX, py);
      // Avoid drawing labels too close to the top/bottom corners of the map frame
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
    if (s % 2 === 0) {
      doc.setFillColor(15, 23, 42);
      doc.rect(sbX + s * segW, sbY, segW, 2, 'FD');
    } else {
      doc.setFillColor(255, 255, 255);
      doc.rect(sbX + s * segW, sbY, segW, 2, 'FD');
    }
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Escala 1:${meta.escala.toLocaleString('pt-PT')}`, sbX, sbY - 1.5);
  doc.setFont('helvetica', 'normal');
  doc.text('0', sbX, sbY + 4.5, { align: 'center' });
  doc.text(`${barMeters / 2} m`, sbX + barWidthMm / 2, sbY + 4.5, { align: 'center' });
  doc.text(`${barMeters} m`, sbX + barWidthMm, sbY + 4.5, { align: 'center' });

  // Footer: Legenda (Left) + Carimbo Técnico (Right)
  const footY = mapY + mapH + 3;
  const legendW = paper.width * 0.34;
  const carimboX = margin + legendW + 3;
  const carimboW = paper.width - margin - carimboX;

  // Legenda Box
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
    meta.camadasAtivasNomes.length > 0
      ? `Camadas PDM/SIG: ${meta.camadasAtivasNomes.join(', ')}`
      : 'Camadas PDM/SIG: Cartografia Base';
  const wrappedLayers = doc.splitTextToSize(layersLabel, legendW - 6);
  doc.text(wrappedLayers.slice(0, 2), margin + 3, footY + 16.5);

  doc.text(
    `Sistema de Referência: PT-TM06 / ETRS89 (EPSG:3763)`,
    margin + 3,
    footY + 26,
  );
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

  // Carimbo Técnico Box
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.rect(carimboX, footY, carimboW, footerHeight - 2);

  // Title banner
  doc.setFillColor(15, 23, 42);
  doc.rect(carimboX, footY, carimboW, 8.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(255, 255, 255);
  doc.text(meta.titulo || 'PLANTA DE LOCALIZAÇÃO', carimboX + 3, footY + 5.6);
  doc.setFontSize(7.5);
  doc.text(`ESCALA 1:${meta.escala.toLocaleString('pt-PT')}`, carimboX + carimboW - 3, footY + 5.6, {
    align: 'right',
  });

  // Carimbo grid rows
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
  doc.text(meta.observacoes || meta.subtitulo || 'Emitido conforme Portaria n.º 71-A/2024', carimboX + 19, row5Y);

  doc.setFont('helvetica', 'bold');
  doc.text('Data:', colMid, row5Y);
  doc.setFont('helvetica', 'normal');
  doc.text(meta.dataEmissao, colMid + 15, row5Y);

  const filenameBase = `planta-localizacao-${(meta.concelho || 'portugal').toLowerCase().replace(/\s+/g, '-')}-1-${meta.escala}`;

  if (outputMode === 'png') {
    // Export the high-res map canvas directly as PNG
    const link = document.createElement('a');
    link.download = `${filenameBase}.png`;
    link.href = mapCanvas.toDataURL('image/png');
    link.click();
    return;
  }

  doc.save(`${filenameBase}.pdf`);
}
