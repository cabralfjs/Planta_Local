import KML from 'ol/format/KML';
import GeoJSON from 'ol/format/GeoJSON';
import GPX from 'ol/format/GPX';
import Feature from 'ol/Feature';
import Polygon from 'ol/geom/Polygon';
import type Geometry from 'ol/geom/Geometry';
import JSZip from 'jszip';
import shp from 'shpjs';
import { PORTUGAL_CRS } from './projections';

export type SupportedSourceCrs = 'AUTO' | 'EPSG:4326' | 'EPSG:3763' | 'EPSG:20790' | 'EPSG:27493';

/**
 * Heuristic to detect whether a coordinate pair looks like WGS84 (Portugal ~ [-10,-6] / [36,43])
 * or PT-TM06 / ETRS89 (|X| < 250000, |Y| < 350000 in meters).
 */
function detectCoordCrs(x: number, y: number): string {
  if (Math.abs(x) <= 180 && Math.abs(y) <= 90) {
    return 'EPSG:4326';
  }
  if (x > 50000 && x < 400000 && y > 0 && y < 650000) {
    // Datum Lisboa (x0=200000, y0=300000) typically has X in [80000, 360000], Y in [10000, 580000]
    return 'EPSG:20790';
  }
  if (Math.abs(x) <= 250000 && Math.abs(y) <= 350000) {
    return 'EPSG:3763';
  }
  return 'EPSG:3857';
}

function findFirstCoord(coords: unknown): [number, number] | null {
  if (!Array.isArray(coords) || coords.length === 0) return null;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    return [coords[0], coords[1]];
  }
  return findFirstCoord(coords[0]);
}

/**
 * Minimal DXF ASCII parser for LWPOLYLINE and POLYLINE entities (common in Portuguese topography CAD).
 */
function parseDxfPolygons(dxfText: string, sourceCrs: string): Feature<Geometry>[] {
  const lines = dxfText.split(/\r?\n/).map((l) => l.trim());
  const features: Feature<Geometry>[] = [];

  let i = 0;
  while (i < lines.length - 1) {
    const code = lines[i];
    const value = lines[i + 1];

    if (code === '0' && value === 'LWPOLYLINE') {
      i += 2;
      const pts: [number, number][] = [];
      let curX: number | null = null;
      let closed = false;

      while (i < lines.length - 1) {
        const c = lines[i];
        const v = lines[i + 1];
        if (c === '0') break;
        if (c === '70' && (parseInt(v, 10) & 1) === 1) {
          closed = true;
        } else if (c === '10') {
          curX = parseFloat(v);
        } else if (c === '20' && curX !== null) {
          const curY = parseFloat(v);
          if (!Number.isNaN(curX) && !Number.isNaN(curY)) {
            pts.push([curX, curY]);
          }
          curX = null;
        }
        i += 2;
      }

      if (pts.length >= 3) {
        if (
          closed ||
          pts[0][0] !== pts[pts.length - 1][0] ||
          pts[0][1] !== pts[pts.length - 1][1]
        ) {
          pts.push([pts[0][0], pts[0][1]]);
        }
        const poly = new Polygon([pts]);
        const effectiveCrs =
          sourceCrs === 'AUTO' ? detectCoordCrs(pts[0][0], pts[0][1]) : sourceCrs;
        if (effectiveCrs !== PORTUGAL_CRS) {
          poly.transform(effectiveCrs, PORTUGAL_CRS);
        }
        features.push(new Feature({ geometry: poly }));
      }
      continue;
    }

    i += 2;
  }

  return features;
}

/**
 * Imports a georeferenced file (KML, KMZ, GeoJSON, GPX, Shapefile .zip, or DXF)
 * and returns OpenLayers Features projected to `EPSG:3763` (PT-TM06 / ETRS89).
 */
export async function importParcelFile(
  file: File,
  sourceCrs: SupportedSourceCrs = 'AUTO',
): Promise<Feature<Geometry>[]> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.kml')) {
    const text = await file.text();
    const kml = new KML({ extractStyles: false });
    return kml.readFeatures(text, {
      dataProjection: 'EPSG:4326',
      featureProjection: PORTUGAL_CRS,
    });
  }

  if (lower.endsWith('.kmz')) {
    const buf = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);
    const kmlEntry = Object.values(zip.files).find((f) =>
      f.name.toLowerCase().endsWith('.kml'),
    );
    if (!kmlEntry) {
      throw new Error('O ficheiro KMZ não contém nenhum ficheiro .kml interno.');
    }
    const text = await kmlEntry.async('text');
    const kml = new KML({ extractStyles: false });
    return kml.readFeatures(text, {
      dataProjection: 'EPSG:4326',
      featureProjection: PORTUGAL_CRS,
    });
  }

  if (lower.endsWith('.gpx')) {
    const text = await file.text();
    const gpx = new GPX();
    return gpx.readFeatures(text, {
      dataProjection: 'EPSG:4326',
      featureProjection: PORTUGAL_CRS,
    });
  }

  if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
    const text = await file.text();
    const json = JSON.parse(text);
    let dataProj: string = sourceCrs === 'AUTO' ? 'EPSG:4326' : sourceCrs;

    if (sourceCrs === 'AUTO') {
      const crsName: string | undefined = json?.crs?.properties?.name;
      if (crsName && crsName.includes('3763')) {
        dataProj = 'EPSG:3763';
      } else if (crsName && crsName.includes('20790')) {
        dataProj = 'EPSG:20790';
      } else {
        const firstFeature = json.features?.[0] || json;
        const coord = findFirstCoord(firstFeature?.geometry?.coordinates);
        if (coord) {
          dataProj = detectCoordCrs(coord[0], coord[1]);
        }
      }
    }

    const fmt = new GeoJSON();
    return fmt.readFeatures(json, {
      dataProjection: dataProj,
      featureProjection: PORTUGAL_CRS,
    });
  }

  if (lower.endsWith('.zip')) {
    const buf = await file.arrayBuffer();
    const geojson = await shp(buf);
    const collections = Array.isArray(geojson) ? geojson : [geojson];
    const fmt = new GeoJSON();
    const all: Feature<Geometry>[] = [];
    for (const col of collections) {
      const feats = fmt.readFeatures(col, {
        dataProjection: 'EPSG:4326',
        featureProjection: PORTUGAL_CRS,
      });
      all.push(...feats);
    }
    return all;
  }

  if (lower.endsWith('.dxf')) {
    const text = await file.text();
    const effective = sourceCrs === 'AUTO' ? 'EPSG:3763' : sourceCrs;
    const feats = parseDxfPolygons(text, effective);
    if (feats.length === 0) {
      throw new Error(
        'Não foram encontrados polígonos (LWPOLYLINE) válidos no ficheiro DXF.',
      );
    }
    return feats;
  }

  throw new Error(
    'Formato não suportado. Utilize KML, KMZ, GeoJSON, GPX, Shapefile (.zip) ou DXF.',
  );
}

/**
 * Parses a pasted list of coordinate pairs (one per line: `X, Y` or `X; Y` or `X Y`).
 */
export function parseManualCoordinates(
  rawText: string,
  sourceCrs: SupportedSourceCrs = 'EPSG:3763',
): Feature<Polygon> {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  const pts: [number, number][] = [];
  for (const line of lines) {
    const parts = line.split(/[;,\s\t]+/).filter(Boolean);
    if (parts.length < 2) continue;
    const a = parseFloat(parts[0].replace(',', '.'));
    const b = parseFloat(parts[1].replace(',', '.'));
    if (!Number.isNaN(a) && !Number.isNaN(b)) {
      pts.push([a, b]);
    }
  }

  if (pts.length < 3) {
    throw new Error('São necessários pelo menos 3 vértices para formar um polígono.');
  }

  // Close ring
  if (pts[0][0] !== pts[pts.length - 1][0] || pts[0][1] !== pts[pts.length - 1][1]) {
    pts.push([pts[0][0], pts[0][1]]);
  }

  const effectiveCrs =
    sourceCrs === 'AUTO' ? detectCoordCrs(pts[0][0], pts[0][1]) : sourceCrs;

  const poly = new Polygon([pts]);
  if (effectiveCrs !== PORTUGAL_CRS) {
    poly.transform(effectiveCrs, PORTUGAL_CRS);
  }

  return new Feature({ geometry: poly });
}

export function exportFeaturesToKml(features: Feature<Geometry>[]): string {
  const kml = new KML({ writeStyles: false });
  return kml.writeFeatures(features, {
    dataProjection: 'EPSG:4326',
    featureProjection: PORTUGAL_CRS,
  });
}

export function exportFeaturesToGeoJson(
  features: Feature<Geometry>[],
  targetCrs: 'EPSG:4326' | 'EPSG:3763' = 'EPSG:4326',
): string {
  const fmt = new GeoJSON();
  return fmt.writeFeatures(features, {
    dataProjection: targetCrs,
    featureProjection: PORTUGAL_CRS,
    decimals: targetCrs === 'EPSG:4326' ? 7 : 3,
  });
}
