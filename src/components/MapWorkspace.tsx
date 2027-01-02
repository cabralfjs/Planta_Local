import { useEffect, useRef } from 'react';
import OLMap from 'ol/Map';
import View from 'ol/View';
import TileLayer from 'ol/layer/Tile';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import OSM from 'ol/source/OSM';
import XYZ from 'ol/source/XYZ';
import TileWMS from 'ol/source/TileWMS';
import Style from 'ol/style/Style';
import Stroke from 'ol/style/Stroke';
import Fill from 'ol/style/Fill';
import CircleStyle from 'ol/style/Circle';
import Draw, { createBox } from 'ol/interaction/Draw';
import Modify from 'ol/interaction/Modify';
import Snap from 'ol/interaction/Snap';
import ScaleLine from 'ol/control/ScaleLine';
import { defaults as defaultControls } from 'ol/control';
import { fromLonLat } from 'ol/proj';
import type Feature from 'ol/Feature';
import type Geometry from 'ol/geom/Geometry';
import { PORTUGAL_CRS, registerPortugueseProjections, toWGS84 } from '../gis/projections';
import { buildProxyUrl, isWmsProxyAvailable } from '../gis/wmsCapabilities';
import type { BaseMapId } from '../gis/pdmCatalog';

registerPortugueseProjections();

export type DrawMode = 'none' | 'polygon' | 'box' | 'modify';

export interface ActiveWmsLayer {
  uid: string;
  title: string;
  wmsUrl: string;
  layerName: string;
  version: string;
  opacity: number;
  visible: boolean;
  crs?: string;
  legendUrl?: string;
}

interface MapWorkspaceProps {
  baseMap: BaseMapId;
  activeWmsLayers: ActiveWmsLayer[];
  drawMode: DrawMode;
  multiPolygonMode: boolean;
  parcelFeatures: Feature<Geometry>[];
  onParcelChange: (features: Feature<Geometry>[]) => void;
  onMapReady: (map: OLMap) => void;
  onCursorMove: (etrs89: [number, number], wgs84: [number, number]) => void;
  onViewMoveEnd?: (centerWgs84: [number, number]) => void;
  onDrawModeChange: (mode: DrawMode) => void;
}

export function MapWorkspace({
  baseMap,
  activeWmsLayers,
  drawMode,
  multiPolygonMode,
  parcelFeatures,
  onParcelChange,
  onMapReady,
  onCursorMove,
  onViewMoveEnd,
  onDrawModeChange,
}: MapWorkspaceProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<OLMap | null>(null);
  const baseLayersRef = useRef<Record<BaseMapId, TileLayer<OSM | XYZ>> | null>(null);
  const wmsLayersMapRef = useRef<Map<string, TileLayer<TileWMS>>>(new Map());
  const vectorSourceRef = useRef<VectorSource<Feature<Geometry>>>(new VectorSource());
  const interactionRef = useRef<{
    draw?: Draw;
    modify?: Modify;
    snap?: Snap;
  }>({});
  const suppressSyncRef = useRef(false);
  const useProxyRef = useRef(true);

  // Initialize OpenLayers Map in EPSG:3763
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    void isWmsProxyAvailable().then((avail) => {
      useProxyRef.current = avail;
    });

    const osmLayer = new TileLayer({
      source: new OSM({ crossOrigin: 'anonymous' }),
      visible: baseMap === 'osm',
      zIndex: 0,
    });

    const satLayer = new TileLayer({
      source: new XYZ({
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        crossOrigin: 'anonymous',
        attributions: 'Esri World Imagery',
      }),
      visible: baseMap === 'satellite',
      zIndex: 0,
    });

    const topoLayer = new TileLayer({
      source: new XYZ({
        url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
        crossOrigin: 'anonymous',
        attributions: 'OpenTopoMap',
      }),
      visible: baseMap === 'topo',
      zIndex: 0,
    });

    baseLayersRef.current = {
      osm: osmLayer,
      satellite: satLayer,
      topo: topoLayer,
    };

    const parcelLayer = new VectorLayer({
      source: vectorSourceRef.current,
      zIndex: 100,
      style: new Style({
        stroke: new Stroke({
          color: '#dc2626',
          width: 3,
        }),
        fill: new Fill({
          color: 'rgba(220, 38, 38, 0.18)',
        }),
        image: new CircleStyle({
          radius: 6,
          fill: new Fill({ color: '#dc2626' }),
          stroke: new Stroke({ color: '#ffffff', width: 2 }),
        }),
      }),
    });

    const initialCenter = fromLonLat([-8.1331, 39.6683], PORTUGAL_CRS);

    const map = new OLMap({
      target: containerRef.current,
      layers: [osmLayer, satLayer, topoLayer, parcelLayer],
      controls: defaultControls({ attribution: false }).extend([
        new ScaleLine({ units: 'metric' }),
      ]),
      view: new View({
        projection: PORTUGAL_CRS,
        center: initialCenter,
        zoom: 7,
        minZoom: 5,
        maxZoom: 21,
      }),
    });

    map.on('pointermove', (evt) => {
      if (evt.dragging) return;
      const [x, y] = evt.coordinate;
      const wgs = toWGS84([x, y], PORTUGAL_CRS);
      onCursorMove([x, y], wgs);
    });

    map.on('moveend', () => {
      const center = map.getView().getCenter();
      if (center && onViewMoveEnd) {
        onViewMoveEnd(toWGS84([center[0], center[1]], PORTUGAL_CRS));
      }
    });

    mapRef.current = map;
    onMapReady(map);

    return () => {
      map.setTarget(undefined);
      mapRef.current = null;
    };
  }, []);

  // Switch Base Map
  useEffect(() => {
    const bases = baseLayersRef.current;
    if (!bases) return;
    (Object.keys(bases) as BaseMapId[]).forEach((id) => {
      bases[id].setVisible(id === baseMap);
    });
  }, [baseMap]);

  // Sync WMS PDM layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const currentMap = wmsLayersMapRef.current;
    const incomingIds = new Set(activeWmsLayers.map((l) => l.uid));

    // Remove deleted layers
    for (const [uid, layer] of currentMap.entries()) {
      if (!incomingIds.has(uid)) {
        map.removeLayer(layer);
        currentMap.delete(uid);
      }
    }

    // Add or update layers
    activeWmsLayers.forEach((cfg, idx) => {
      let existing = currentMap.get(cfg.uid);
      if (!existing) {
        const source = new TileWMS({
          url: cfg.wmsUrl,
          params: {
            LAYERS: cfg.layerName,
            TILED: true,
            VERSION: cfg.version || '1.3.0',
            FORMAT: 'image/png',
            TRANSPARENT: true,
          },
          projection: cfg.crs || PORTUGAL_CRS,
          crossOrigin: 'anonymous',
          tileLoadFunction: (tile, src) => {
            const img = (tile as unknown as { getImage: () => HTMLImageElement }).getImage();
            img.crossOrigin = 'anonymous';
            img.src = useProxyRef.current ? buildProxyUrl(src) : src;
          },
        });

        existing = new TileLayer({
          source,
          opacity: cfg.opacity,
          visible: cfg.visible,
          zIndex: 10 + idx,
        });
        currentMap.set(cfg.uid, existing);
        map.addLayer(existing);
      } else {
        existing.setOpacity(cfg.opacity);
        existing.setVisible(cfg.visible);
        existing.setZIndex(10 + idx);
      }
    });
  }, [activeWmsLayers]);

  // Sync external parcelFeatures into VectorSource
  useEffect(() => {
    if (suppressSyncRef.current) {
      suppressSyncRef.current = false;
      return;
    }
    const src = vectorSourceRef.current;
    src.clear();
    if (parcelFeatures.length > 0) {
      src.addFeatures(parcelFeatures);
    }
  }, [parcelFeatures]);

  // Handle Draw / Modify interactions
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const { draw, modify, snap } = interactionRef.current;
    if (draw) map.removeInteraction(draw);
    if (modify) map.removeInteraction(modify);
    if (snap) map.removeInteraction(snap);
    interactionRef.current = {};

    const src = vectorSourceRef.current;

    if (drawMode === 'polygon' || drawMode === 'box') {
      const newDraw = new Draw({
        source: src,
        type: drawMode === 'box' ? 'Circle' : 'Polygon',
        geometryFunction: drawMode === 'box' ? createBox() : undefined,
      });

      newDraw.on('drawstart', () => {
        if (!multiPolygonMode) {
          src.clear();
        }
      });

      newDraw.on('drawend', (evt) => {
        suppressSyncRef.current = true;
        const nextFeatures = multiPolygonMode
          ? [...src.getFeatures(), evt.feature]
          : [evt.feature];
        onParcelChange(nextFeatures);
        onDrawModeChange('none');
      });

      const newSnap = new Snap({ source: src });
      map.addInteraction(newDraw);
      map.addInteraction(newSnap);
      interactionRef.current = { draw: newDraw, snap: newSnap };
    } else if (drawMode === 'modify') {
      const newModify = new Modify({ source: src });
      newModify.on('modifyend', () => {
        suppressSyncRef.current = true;
        onParcelChange([...src.getFeatures()]);
      });
      const newSnap = new Snap({ source: src });
      map.addInteraction(newModify);
      map.addInteraction(newSnap);
      interactionRef.current = { modify: newModify, snap: newSnap };
    }
  }, [drawMode, multiPolygonMode]);

  return (
    <div
      ref={containerRef}
      className="h-full w-full bg-slate-900"
      aria-label="Mapa interativo em ETRS89 / PT-TM06"
    />
  );
}
