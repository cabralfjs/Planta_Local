import proj4 from 'proj4';
import { register } from 'ol/proj/proj4';
import { get as getProjection, transform } from 'ol/proj';
import type Geometry from 'ol/geom/Geometry';
import Polygon from 'ol/geom/Polygon';
import MultiPolygon from 'ol/geom/MultiPolygon';
import { getArea, getLength } from 'ol/sphere';

let registered = false;

/**
 * Registers Portuguese official coordinate reference systems in proj4 and OpenLayers:
 * - EPSG:3763: ETRS89 / Portugal TM06 (Official Mainland Portugal CRS)
 * - EPSG:20790: Lisboa (Hayford-Gauss IGeoE) - legacy CAD/topography
 * - EPSG:27493: Datum 73 / Modified Portuguese Grid - legacy DGT/CAOP
 * - EPSG:5015: PTRA08-UTM / zone 28N (Madeira)
 * - EPSG:5014: PTRA08-UTM / zone 26N (Açores Central / Ocidental)
 */
export function registerPortugueseProjections(): void {
  if (registered) return;

  proj4.defs(
    'EPSG:3763',
    '+proj=tmerc +lat_0=39.66825833333333 +lon_0=-8.133108333333334 +k=1 +x_0=0 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  );

  proj4.defs(
    'EPSG:20790',
    '+proj=tmerc +lat_0=39.66666666666666 +lon_0=-8.131906111111112 +k=1 +x_0=200000 +y_0=300000 +ellps=intl +towgs84=-304.046,-60.576,103.64,0,0,0,0 +units=m +no_defs +type=crs',
  );

  proj4.defs(
    'EPSG:27493',
    '+proj=tmerc +lat_0=39.66666666666666 +lon_0=-8.131906111111112 +k=1 +x_0=180.598 +y_0=-86.99 +ellps=intl +towgs84=-223.237,110.193,36.649,0,0,0,0 +units=m +no_defs +type=crs',
  );

  proj4.defs(
    'EPSG:5015',
    '+proj=utm +zone=28 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  );

  proj4.defs(
    'EPSG:5014',
    '+proj=utm +zone=26 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  );

  register(proj4);

  const epsg3763 = getProjection('EPSG:3763');
  if (epsg3763) {
    // Generous extent covering Portugal Continental + offshore buffer
    epsg3763.setExtent([-160000, -330000, 180000, 310000]);
  }

  registered = true;
}

export const PORTUGAL_CRS = 'EPSG:3763';

export interface ParcelMetrics {
  areaM2: number;
  areaHa: number;
  perimeterM: number;
  centroid3763: [number, number];
  centroid4326: [number, number];
  vertices3763: [number, number][];
}

export function toETRS89(
  coord: [number, number],
  sourceProj: string = PORTUGAL_CRS,
): [number, number] {
  if (sourceProj === 'EPSG:3763') return [coord[0], coord[1]];
  const res = transform(coord, sourceProj, 'EPSG:3763');
  return [res[0], res[1]];
}

export function toWGS84(
  coord: [number, number],
  sourceProj: string = PORTUGAL_CRS,
): [number, number] {
  if (sourceProj === 'EPSG:4326') return [coord[0], coord[1]];
  const res = transform(coord, sourceProj, 'EPSG:4326');
  return [res[0], res[1]];
}

export function calculateParcelMetrics(
  geometry: Geometry,
  mapProjection: string = PORTUGAL_CRS,
): ParcelMetrics {
  const cloned = geometry.clone();
  if (mapProjection !== 'EPSG:3763') {
    cloned.transform(mapProjection, 'EPSG:3763');
  }

  const areaM2 = getArea(cloned, { projection: 'EPSG:3763' });
  const perimeterM = getLength(cloned, { projection: 'EPSG:3763' });

  let centroid3763: [number, number] = [0, 0];
  let vertices3763: [number, number][] = [];

  if (cloned instanceof Polygon) {
    const interior = cloned.getInteriorPoint().getCoordinates();
    centroid3763 = [interior[0], interior[1]];
    const ring = cloned.getLinearRing(0);
    if (ring) {
      const coords = ring.getCoordinates();
      // Exclude closing duplicate vertex if present
      const len =
        coords.length > 1 &&
        coords[0][0] === coords[coords.length - 1][0] &&
        coords[0][1] === coords[coords.length - 1][1]
          ? coords.length - 1
          : coords.length;
      vertices3763 = coords.slice(0, len).map((c) => [c[0], c[1]]);
    }
  } else if (cloned instanceof MultiPolygon) {
    const firstPoly = cloned.getPolygon(0);
    if (firstPoly) {
      const interior = firstPoly.getInteriorPoint().getCoordinates();
      centroid3763 = [interior[0], interior[1]];
      const ring = firstPoly.getLinearRing(0);
      if (ring) {
        vertices3763 = ring.getCoordinates().map((c) => [c[0], c[1]]);
      }
    }
  } else {
    const ext = cloned.getExtent();
    centroid3763 = [(ext[0] + ext[2]) / 2, (ext[1] + ext[3]) / 2];
  }

  const centroid4326 = toWGS84(centroid3763, 'EPSG:3763');

  return {
    areaM2,
    areaHa: areaM2 / 10000,
    perimeterM,
    centroid3763,
    centroid4326,
    vertices3763,
  };
}

/**
 * Computes combined metrics across one or more geometries in EPSG:3763.
 */
export function calculateMultiParcelMetrics(
  geometries: Geometry[],
  mapProjection: string = PORTUGAL_CRS,
): ParcelMetrics | null {
  if (geometries.length === 0) return null;
  if (geometries.length === 1) {
    return calculateParcelMetrics(geometries[0], mapProjection);
  }

  let totalArea = 0;
  let totalPerimeter = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let firstVertices: [number, number][] = [];

  for (let idx = 0; idx < geometries.length; idx++) {
    const m = calculateParcelMetrics(geometries[idx], mapProjection);
    totalArea += m.areaM2;
    totalPerimeter += m.perimeterM;
    if (idx === 0) firstVertices = m.vertices3763;

    const cloned = geometries[idx].clone();
    if (mapProjection !== 'EPSG:3763') {
      cloned.transform(mapProjection, 'EPSG:3763');
    }
    const ext = cloned.getExtent();
    if (ext[0] < minX) minX = ext[0];
    if (ext[1] < minY) minY = ext[1];
    if (ext[2] > maxX) maxX = ext[2];
    if (ext[3] > maxY) maxY = ext[3];
  }

  const centroid3763: [number, number] = [(minX + maxX) / 2, (minY + maxY) / 2];
  const centroid4326 = toWGS84(centroid3763, 'EPSG:3763');

  return {
    areaM2: totalArea,
    areaHa: totalArea / 10000,
    perimeterM: totalPerimeter,
    centroid3763,
    centroid4326,
    vertices3763: firstVertices,
  };
}

export function formatNumberPT(val: number, decimals = 2): string {
  return val.toLocaleString('pt-PT', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}
