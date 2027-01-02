import { useMemo, useRef, useState } from 'react';
import type OLMap from 'ol/Map';
import type Feature from 'ol/Feature';
import type Geometry from 'ol/geom/Geometry';
import { fromLonLat } from 'ol/proj';
import { boundingExtent } from 'ol/extent';
import {
  Compass,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileDown,
  FileUp,
  Globe,
  Layers,
  MapPin,
  Pentagon,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import {
  MapWorkspace,
  type ActiveWmsLayer,
  type DrawMode,
} from './components/MapWorkspace';
import {
  PORTUGAL_CRS,
  calculateMultiParcelMetrics,
  formatNumberPT,
} from './gis/projections';
import {
  MUNICIPALITIES,
  NATIONAL_DGT_SERVICES,
  findNearestMunicipality,
  type BaseMapId,
  type MunicipalityPreset,
  type PdmEndpointPreset,
} from './gis/pdmCatalog';
import {
  fetchWmsCapabilities,
  type WmsCapabilitiesResult,
} from './gis/wmsCapabilities';
import {
  searchSnigPdmWms,
  type SnigWmsEntry,
} from './gis/snigSearch';
import {
  exportFeaturesToGeoJson,
  exportFeaturesToKml,
  importParcelFile,
  parseManualCoordinates,
  type SupportedSourceCrs,
} from './gis/importers';
import {
  generatePlantaPdf,
  type LegalScale,
  type PaperFormat,
  type PaperOrientation,
  type PlantaMetadata,
} from './gis/plantaGenerator';

type SidebarTab = 'parcela' | 'pdm' | 'planta';

export default function App() {
  const mapRef = useRef<OLMap | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<SidebarTab>('parcela');
  const [baseMap, setBaseMap] = useState<BaseMapId>('satellite');
  const [drawMode, setDrawMode] = useState<DrawMode>('none');
  const [multiPolygonMode, setMultiPolygonMode] = useState(false);
  const [parcelFeatures, setParcelFeatures] = useState<Feature<Geometry>[]>([]);
  const [extraAttributes, setExtraAttributes] = useState<{ key: string; value: string }[]>([]);
  const [logoDataUrl, setLogoDataUrl] = useState<string | undefined>(() => {
    try {
      return localStorage.getItem('geoplanta_logo_v1') || undefined;
    } catch {
      return undefined;
    }
  });

  // Cursor coordinates
  const [cursorEtrs, setCursorEtrs] = useState<[number, number]>([0, 0]);
  const [cursorWgs, setCursorWgs] = useState<[number, number]>([-8.1331, 39.6683]);

  // Import state
  const [importCrs, setImportCrs] = useState<SupportedSourceCrs>('AUTO');
  const [importError, setImportError] = useState<string | null>(null);
  const [showManualCoords, setShowManualCoords] = useState(false);
  const [manualCoordsText, setManualCoordsText] = useState('');
  const [manualCrs, setManualCrs] = useState<SupportedSourceCrs>('EPSG:3763');

  // Municipality & PDM WMS state
  const [muniSearch, setMuniSearch] = useState('');
  const [selectedMuniId, setSelectedMuniId] = useState<string>('sintra');
  const [detectedMuni, setDetectedMuni] = useState<MunicipalityPreset | null>(null);
  const [autoFollowMuni, setAutoFollowMuni] = useState(true);
  const [customWmsUrl, setCustomWmsUrl] = useState<string>(
    MUNICIPALITIES.find((m) => m.id === 'sintra')?.endpoints[0]?.wmsUrl ?? '',
  );
  const [wmsLoading, setWmsLoading] = useState(false);
  const [wmsError, setWmsError] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<WmsCapabilitiesResult | null>(null);
  const [activeWmsLayers, setActiveWmsLayers] = useState<ActiveWmsLayer[]>([]);
  const [snigResults, setSnigResults] = useState<SnigWmsEntry[]>([]);
  const [snigLoading, setSnigLoading] = useState(false);
  const [snigError, setSnigError] = useState<string | null>(null);
  const [savedMuniEndpoints, setSavedMuniEndpoints] = useState<
    Record<string, PdmEndpointPreset[]>
  >(() => {
    try {
      const raw = localStorage.getItem('geoplanta_saved_wms_v1');
      return raw ? (JSON.parse(raw) as Record<string, PdmEndpointPreset[]>) : {};
    } catch {
      return {};
    }
  });

  // Planta de Localização metadata
  const [plantaMeta, setPlantaMeta] = useState<PlantaMetadata>({
    titulo: 'PLANTA DE LOCALIZAÇÃO',
    subtitulo: 'Instrução de Procedimento Urbanístico — Portaria n.º 71-A/2024',
    requerente: '',
    localizacao: '',
    freguesia: '',
    concelho: 'Sintra',
    artigoMatricial: '',
    descricaoPredial: '',
    processo: '',
    tecnico: '',
    dataEmissao: new Date().toLocaleDateString('pt-PT'),
    fonteCartografica: 'DGT / SNIT / Cartografia Municipal',
    observacoes: '',
    escala: 2000,
    formato: 'A4',
    orientacao: 'landscape',
    mostrarGrelha: true,
    umaPaginaPorCamada: true,
    incluirPaginaLegenda: true,
    incluirOrtofotoSobPdm: false,
    camadasAtivasNomes: [],
  });
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const metrics = useMemo(() => {
    const geoms = parcelFeatures
      .map((f) => f.getGeometry())
      .filter((g): g is Geometry => Boolean(g));
    return calculateMultiParcelMetrics(geoms, PORTUGAL_CRS);
  }, [parcelFeatures]);

  const filteredMunicipalities = useMemo(() => {
    const q = muniSearch.trim().toLowerCase();
    if (!q) return MUNICIPALITIES;
    return MUNICIPALITIES.filter(
      (m) =>
        m.name.toLowerCase().includes(q) || m.district.toLowerCase().includes(q),
    );
  }, [muniSearch]);

  const selectedMuni = useMemo(
    () => MUNICIPALITIES.find((m) => m.id === selectedMuniId) || MUNICIPALITIES[0],
    [selectedMuniId],
  );

  function applyMunicipality(m: MunicipalityPreset, shouldZoom = false) {
    setSelectedMuniId(m.id);
    setPlantaMeta((prev) => ({ ...prev, concelho: m.name }));
    setCapabilities(null);
    setWmsError(null);
    setSnigResults([]);
    setSnigError(null);
    if (m.endpoints.length > 0) {
      setCustomWmsUrl(m.endpoints[0].wmsUrl);
    } else {
      setCustomWmsUrl('');
    }
    if (shouldZoom) {
      zoomToMunicipality(m.center, m.name);
    }
  }

  function handleViewMoveEnd(centerLonLat: [number, number]) {
    const nearest = findNearestMunicipality(centerLonLat[0], centerLonLat[1]);
    setDetectedMuni(nearest);
    if (autoFollowMuni && nearest.id !== selectedMuniId) {
      applyMunicipality(nearest, false);
    }
  }

  function zoomToFeatures(features: Feature<Geometry>[]) {
    const map = mapRef.current;
    if (!map || features.length === 0) return;
    const extents = features
      .map((f) => f.getGeometry()?.getExtent())
      .filter((e): e is [number, number, number, number] => Boolean(e));
    if (extents.length === 0) return;
    const combined = boundingExtent(
      extents.flatMap((e) => [
        [e[0], e[1]],
        [e[2], e[3]],
      ]),
    );
    map.getView().fit(combined, {
      padding: [60, 60, 60, 60],
      maxZoom: 18,
      duration: 500,
    });
  }

  function zoomToMunicipality(centerLonLat: [number, number], name: string) {
    const map = mapRef.current;
    if (!map) return;
    const center = fromLonLat(centerLonLat, PORTUGAL_CRS);
    map.getView().animate({
      center,
      zoom: 13,
      duration: 500,
    });
    setPlantaMeta((prev) => ({ ...prev, concelho: name }));
  }

  async function handleFileImport(file: File) {
    setImportError(null);
    try {
      const feats = await importParcelFile(file, importCrs);
      if (feats.length === 0) {
        setImportError('O ficheiro não contém geometrias válidas.');
        return;
      }
      const next = multiPolygonMode ? [...parcelFeatures, ...feats] : feats;
      setParcelFeatures(next);
      zoomToFeatures(next);

      // Extract non-geometry attributes from imported KML/GeoJSON/Shapefile
      const collected: { key: string; value: string }[] = [];
      const seenKeys = new Set<string>();
      const ignored = new Set(['geometry', 'styleurl', 'tessellate', 'extrude', 'visibility', 'altitudemode']);
      for (const f of feats) {
        const props = f.getProperties();
        for (const [k, v] of Object.entries(props)) {
          if (ignored.has(k.toLowerCase()) || seenKeys.has(k)) continue;
          if (v === null || v === undefined) continue;
          const strVal = String(v).trim();
          if (!strVal || strVal.length > 120) continue;
          seenKeys.add(k);
          collected.push({ key: k, value: strVal });
        }
      }
      setExtraAttributes(collected);

      // Auto-fill empty Carimbo fields when matching attributes exist
      setPlantaMeta((prev) => {
        const nextMeta = { ...prev };
        for (const { key, value } of collected) {
          const lk = key.toLowerCase();
          if (!nextMeta.freguesia && lk.includes('freg')) nextMeta.freguesia = value;
          else if (!nextMeta.concelho && (lk.includes('concelho') || lk.includes('municip'))) nextMeta.concelho = value;
          else if (!nextMeta.artigoMatricial && (lk.includes('artigo') || lk.includes('matriz') || lk.includes('nip'))) nextMeta.artigoMatricial = value;
          else if (!nextMeta.descricaoPredial && (lk.includes('crp') || lk.includes('predial') || lk.includes('desc'))) nextMeta.descricaoPredial = value;
          else if (!nextMeta.localizacao && (lk === 'name' || lk.includes('local') || lk.includes('morada') || lk.includes('designa'))) nextMeta.localizacao = value;
        }
        return nextMeta;
      });
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Erro ao importar o ficheiro.',
      );
    }
  }

  function handleLogoUpload(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoDataUrl(reader.result);
        try {
          localStorage.setItem('geoplanta_logo_v1', reader.result);
        } catch {
          // ignore storage quota
        }
      }
    };
    reader.readAsDataURL(file);
  }

  function handleManualCoordsImport() {
    setImportError(null);
    try {
      const feat = parseManualCoordinates(manualCoordsText, manualCrs);
      const next = [feat];
      setParcelFeatures(next);
      zoomToFeatures(next);
      setShowManualCoords(false);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Erro ao ler coordenadas.',
      );
    }
  }

  function handleExportParcel(format: 'kml' | 'geojson-wgs84' | 'geojson-etrs89') {
    if (parcelFeatures.length === 0) return;
    let content = '';
    let filename = 'parcela';
    let mime = 'application/json';

    if (format === 'kml') {
      content = exportFeaturesToKml(parcelFeatures);
      filename = 'parcela.kml';
      mime = 'application/vnd.google-earth.kml+xml';
    } else if (format === 'geojson-wgs84') {
      content = exportFeaturesToGeoJson(parcelFeatures, 'EPSG:4326');
      filename = 'parcela-wgs84.geojson';
    } else {
      content = exportFeaturesToGeoJson(parcelFeatures, 'EPSG:3763');
      filename = 'parcela-etrs89.geojson';
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function saveCustomEndpointForMuni(muniId: string, title: string, wmsUrl: string) {
    setSavedMuniEndpoints((prev) => {
      const existing = prev[muniId] || [];
      if (existing.some((e) => e.wmsUrl === wmsUrl)) return prev;
      const builtIn = MUNICIPALITIES.find((m) => m.id === muniId)?.endpoints || [];
      if (builtIn.some((e) => e.wmsUrl === wmsUrl)) return prev;
      const nextEntry: PdmEndpointPreset = {
        id: `saved-${Date.now()}`,
        label: title || `PDM Guardado`,
        category: 'Ordenamento',
        wmsUrl,
        version: '1.3.0',
        preferredCrs: 'EPSG:3763',
      };
      const updated = { ...prev, [muniId]: [nextEntry, ...existing] };
      try {
        localStorage.setItem('geoplanta_saved_wms_v1', JSON.stringify(updated));
      } catch {
        // ignore storage quota errors
      }
      return updated;
    });
  }

  function removeSavedEndpoint(muniId: string, epId: string) {
    setSavedMuniEndpoints((prev) => {
      const updated = {
        ...prev,
        [muniId]: (prev[muniId] || []).filter((e) => e.id !== epId),
      };
      try {
        localStorage.setItem('geoplanta_saved_wms_v1', JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  }

  async function handleSearchSnig(muniName: string) {
    setSnigLoading(true);
    setSnigError(null);
    setSnigResults([]);
    try {
      const list = await searchSnigPdmWms(muniName);
      setSnigResults(list);
      if (list.length === 0) {
        setSnigError(
          `Não foram encontrados links WMS diretos para "PDM ${muniName}" no catálogo SNIG.`,
        );
      }
    } catch (err) {
      setSnigError(
        err instanceof Error
          ? err.message
          : 'Erro ao pesquisar no catálogo SNIG.',
      );
    } finally {
      setSnigLoading(false);
    }
  }

  async function handleInspectWms(urlToInspect: string, labelOverride?: string) {
    setWmsLoading(true);
    setWmsError(null);
    try {
      const res = await fetchWmsCapabilities(urlToInspect);
      setCapabilities(res);
      if (res.layers.length === 0) {
        setWmsError('O serviço WMS respondeu, mas não listou camadas públicas.');
      } else {
        // Auto-save working endpoint into the selected municipality's menu
        saveCustomEndpointForMuni(
          selectedMuniId,
          labelOverride || res.serviceTitle || `PDM ${selectedMuni.name}`,
          urlToInspect.trim(),
        );
      }
    } catch (err) {
      setCapabilities(null);
      setWmsError(
        err instanceof Error
          ? err.message
          : 'Não foi possível contactar o servidor WMS.',
      );
    } finally {
      setWmsLoading(false);
    }
  }

  function handleSelectPreset(preset: PdmEndpointPreset) {
    setCustomWmsUrl(preset.wmsUrl);
    void handleInspectWms(preset.wmsUrl, preset.label);
  }

  function toggleWmsLayer(
    wmsUrl: string,
    layerName: string,
    title: string,
    version: string,
    crsList: string[],
    legendUrl?: string,
  ) {
    const uid = `${wmsUrl}::${layerName}`;
    const exists = activeWmsLayers.some((l) => l.uid === uid);
    if (exists) {
      setActiveWmsLayers((prev) => prev.filter((l) => l.uid !== uid));
    } else {
      const preferredCrs = crsList.includes('EPSG:3763')
        ? 'EPSG:3763'
        : crsList.includes('EPSG:3857')
          ? 'EPSG:3857'
          : 'EPSG:3857';
      setActiveWmsLayers((prev) => [
        ...prev,
        {
          uid,
          title,
          wmsUrl,
          layerName,
          version,
          opacity: 0.78,
          visible: true,
          crs: preferredCrs,
          legendUrl,
        },
      ]);
    }
  }

  async function handleGeneratePlanta(mode: 'pdf' | 'png') {
    if (!mapRef.current) return;
    setPdfError(null);
    setGeneratingPdf(true);
    try {
      const visibleWms = activeWmsLayers.filter((l) => l.visible);
      const activeNames = visibleWms.map((l) => l.title);

      await generatePlantaPdf(
        mapRef.current,
        parcelFeatures,
        metrics,
        {
          ...plantaMeta,
          camadasAtivasNomes: activeNames,
          activeLayers: visibleWms,
          logoDataUrl,
          extraAttributes,
        },
        mode,
      );
    } catch (err) {
      setPdfError(
        err instanceof Error ? err.message : 'Erro ao gerar a planta.',
      );
    } finally {
      setGeneratingPdf(false);
    }
  }

  return (
    <div className="flex h-screen w-screen flex-col bg-slate-950 text-slate-100">
      {/* Top Header */}
      <header className="flex h-13 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/95 px-4">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600/20 text-emerald-400 ring-1 ring-emerald-500/40">
            <Compass className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-tight text-white">
              GeoPlanta PT
            </h1>
            <p className="text-[11px] text-slate-400">
              Plantas de Localização (RJUE / ETRS89) &amp; PDM Municipais
            </p>
          </div>
        </div>

        {/* Base map selector */}
        <div className="flex items-center gap-2">
          <span className="hidden text-xs text-slate-400 sm:inline">Mapa Base:</span>
          <div className="flex rounded-lg bg-slate-800 p-0.5 ring-1 ring-slate-700">
            {(
              [
                { id: 'satellite', label: 'Ortofoto / Satélite' },
                { id: 'osm', label: 'OSM Ruas' },
                { id: 'topo', label: 'Topográfico' },
              ] as const
            ).map((b) => (
              <button
                key={b.id}
                onClick={() => setBaseMap(b.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  baseMap === b.id
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Main Content: Sidebar + Map */}
      <div className="flex min-h-0 flex-1">
        {/* Left Sidebar */}
        <aside className="flex w-96 shrink-0 flex-col border-r border-slate-800 bg-slate-900">
          {/* Navigation Tabs */}
          <div className="grid grid-cols-3 border-b border-slate-800 bg-slate-950/50">
            <button
              onClick={() => setActiveTab('parcela')}
              className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium transition ${
                activeTab === 'parcela'
                  ? 'border-b-2 border-emerald-500 bg-slate-900 text-emerald-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Pentagon className="h-3.5 w-3.5" />
              Parcela
            </button>
            <button
              onClick={() => setActiveTab('pdm')}
              className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium transition ${
                activeTab === 'pdm'
                  ? 'border-b-2 border-emerald-500 bg-slate-900 text-emerald-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              PDM ({activeWmsLayers.filter((l) => l.visible).length})
            </button>
            <button
              onClick={() => setActiveTab('planta')}
              className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium transition ${
                activeTab === 'planta'
                  ? 'border-b-2 border-emerald-500 bg-slate-900 text-emerald-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Printer className="h-3.5 w-3.5" />
              Emitir Planta
            </button>
          </div>

          {/* Tab Body */}
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {/* TAB 1: PARCELA */}
            {activeTab === 'parcela' && (
              <>
                <section className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Desenho no Mapa
                  </h2>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() =>
                        setDrawMode(drawMode === 'polygon' ? 'none' : 'polygon')
                      }
                      className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium ring-1 transition ${
                        drawMode === 'polygon'
                          ? 'bg-red-600 text-white ring-red-500'
                          : 'bg-slate-800 text-slate-200 ring-slate-700 hover:bg-slate-700'
                      }`}
                    >
                      <Pentagon className="h-3.5 w-3.5" />
                      {drawMode === 'polygon' ? 'A desenhar...' : 'Desenhar Polígono'}
                    </button>
                    <button
                      onClick={() =>
                        setDrawMode(drawMode === 'box' ? 'none' : 'box')
                      }
                      className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium ring-1 transition ${
                        drawMode === 'box'
                          ? 'bg-red-600 text-white ring-red-500'
                          : 'bg-slate-800 text-slate-200 ring-slate-700 hover:bg-slate-700'
                      }`}
                    >
                      <Square className="h-3.5 w-3.5" />
                      Retângulo
                    </button>
                    <button
                      onClick={() =>
                        setDrawMode(drawMode === 'modify' ? 'none' : 'modify')
                      }
                      disabled={parcelFeatures.length === 0}
                      className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium ring-1 transition disabled:opacity-40 ${
                        drawMode === 'modify'
                          ? 'bg-amber-600 text-white ring-amber-500'
                          : 'bg-slate-800 text-slate-200 ring-slate-700 hover:bg-slate-700'
                      }`}
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Editar Vértices
                    </button>
                    <button
                      onClick={() => {
                        setDrawMode('none');
                        setParcelFeatures([]);
                        setExtraAttributes([]);
                      }}
                      disabled={parcelFeatures.length === 0}
                      className="flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-medium text-rose-300 ring-1 ring-slate-700 transition hover:bg-rose-950/50 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Limpar
                    </button>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={multiPolygonMode}
                      onChange={(e) => setMultiPolygonMode(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    Acumular múltiplos polígonos (não substituir o anterior)
                  </label>
                  {parcelFeatures.length > 0 && (
                    <div className="space-y-1 rounded-lg bg-slate-950/60 p-2 text-[11px] ring-1 ring-slate-800">
                      <div className="font-medium text-emerald-400">
                        {parcelFeatures.length}{' '}
                        {parcelFeatures.length === 1 ? 'polígono ativo' : 'polígonos ativos'}
                      </div>
                      {extraAttributes.length > 0 && (
                        <div className="max-h-24 space-y-0.5 overflow-y-auto border-t border-slate-800 pt-1 text-[10px] text-slate-400">
                          {extraAttributes.slice(0, 8).map((attr) => (
                            <div key={attr.key} className="truncate">
                              <strong className="text-slate-300">{attr.key}:</strong> {attr.value}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </section>

                <section className="space-y-2 border-t border-slate-800 pt-4">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Importar Ficheiro Georreferenciado
                  </h2>
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-slate-400">CRS de origem:</label>
                    <select
                      value={importCrs}
                      onChange={(e) =>
                        setImportCrs(e.target.value as SupportedSourceCrs)
                      }
                      className="flex-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-100"
                    >
                      <option value="AUTO">Deteção Automática</option>
                      <option value="EPSG:4326">WGS84 (KML/GPX/GeoJSON)</option>
                      <option value="EPSG:3763">PT-TM06 / ETRS89 (EPSG:3763)</option>
                      <option value="EPSG:20790">Datum Lisboa / Hayford-Gauss (20790)</option>
                      <option value="EPSG:27493">Datum 73 (EPSG:27493)</option>
                    </select>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".kml,.kmz,.geojson,.json,.gpx,.zip,.dxf"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleFileImport(file);
                      e.target.value = '';
                    }}
                  />

                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="flex w-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-700 bg-slate-950/60 px-4 py-4 text-center transition hover:border-emerald-500/60 hover:bg-slate-800/40"
                  >
                    <FileUp className="h-5 w-5 text-emerald-400" />
                    <span className="text-xs font-medium text-slate-200">
                      Carregar KML, KMZ, GeoJSON, GPX, Shapefile (.zip) ou DXF
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Reprojeção automática para PT-TM06 / ETRS89
                    </span>
                  </button>

                  <button
                    onClick={() => setShowManualCoords(!showManualCoords)}
                    className="w-full rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 ring-1 ring-slate-700 hover:bg-slate-700"
                  >
                    {showManualCoords
                      ? 'Fechar Coordenadas Manuais'
                      : 'Colar Lista de Coordenadas (ETRS89 / WGS84)'}
                  </button>

                  {showManualCoords && (
                    <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-950 p-3">
                      <select
                        value={manualCrs}
                        onChange={(e) =>
                          setManualCrs(e.target.value as SupportedSourceCrs)
                        }
                        className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs"
                      >
                        <option value="EPSG:3763">PT-TM06 / ETRS89 (M, P em metros)</option>
                        <option value="EPSG:4326">WGS84 (Longitude, Latitude)</option>
                        <option value="EPSG:20790">Datum Lisboa (EPSG:20790)</option>
                      </select>
                      <textarea
                        rows={4}
                        value={manualCoordsText}
                        onChange={(e) => setManualCoordsText(e.target.value)}
                        placeholder={'-99250.10, -96420.50\n-99210.40, -96420.50\n-99210.40, -96465.20\n-99250.10, -96465.20'}
                        className="w-full rounded border border-slate-700 bg-slate-900 p-2 font-mono text-[11px] text-slate-100"
                      />
                      <button
                        onClick={handleManualCoordsImport}
                        className="w-full rounded-md bg-emerald-600 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                      >
                        Criar Polígono
                      </button>
                    </div>
                  )}

                  {importError && (
                    <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
                      {importError}
                    </div>
                  )}
                </section>

                {/* Parcel Metrics */}
                {metrics && (
                  <section className="space-y-3 border-t border-slate-800 pt-4">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                        Dados da Parcela (ETRS89)
                      </h2>
                      <button
                        onClick={() => zoomToFeatures(parcelFeatures)}
                        className="flex items-center gap-1 text-[11px] text-emerald-400 hover:underline"
                      >
                        <MapPin className="h-3 w-3" />
                        Centrar
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-950/80 p-3 ring-1 ring-slate-800">
                      <div>
                        <div className="text-[11px] text-slate-400">Área</div>
                        <div className="text-sm font-semibold text-white">
                          {formatNumberPT(metrics.areaM2)} m²
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {formatNumberPT(metrics.areaHa, 4)} ha
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">Perímetro</div>
                        <div className="text-sm font-semibold text-white">
                          {formatNumberPT(metrics.perimeterM)} m
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {metrics.vertices3763.length} vértices
                        </div>
                      </div>
                      <div className="col-span-2 border-t border-slate-800 pt-2">
                        <div className="text-[11px] text-slate-400">
                          Centroide (PT-TM06 / ETRS89)
                        </div>
                        <div className="font-mono text-xs text-emerald-300">
                          M: {formatNumberPT(metrics.centroid3763[0])} m | P:{' '}
                          {formatNumberPT(metrics.centroid3763[1])} m
                        </div>
                      </div>
                    </div>

                    {/* Export buttons */}
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => handleExportParcel('kml')}
                        className="flex flex-1 items-center justify-center gap-1 rounded-md bg-slate-800 py-1.5 text-[11px] font-medium text-slate-200 ring-1 ring-slate-700 hover:bg-slate-700"
                      >
                        <Download className="h-3 w-3" /> KML
                      </button>
                      <button
                        onClick={() => handleExportParcel('geojson-etrs89')}
                        className="flex flex-1 items-center justify-center gap-1 rounded-md bg-slate-800 py-1.5 text-[11px] font-medium text-slate-200 ring-1 ring-slate-700 hover:bg-slate-700"
                      >
                        <Download className="h-3 w-3" /> GeoJSON 3763
                      </button>
                    </div>
                  </section>
                )}
              </>
            )}

            {/* TAB 2: PDM & CAMADAS MUNICIPAIS */}
            {activeTab === 'pdm' && (
              <>
                <section className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Município ({MUNICIPALITIES.length} concelhos)
                    </h2>
                    <label className="flex cursor-pointer items-center gap-1 text-[11px] text-emerald-400">
                      <input
                        type="checkbox"
                        checked={autoFollowMuni}
                        onChange={(e) => setAutoFollowMuni(e.target.checked)}
                        className="accent-emerald-500"
                      />
                      Deteção automática
                    </label>
                  </div>

                  {detectedMuni && (
                    <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-2.5 py-1.5 text-[11px]">
                      <span className="text-emerald-200">
                        Zona visível: <strong>{detectedMuni.name}</strong> ({detectedMuni.district})
                      </span>
                      {detectedMuni.id !== selectedMuniId && (
                        <button
                          onClick={() => applyMunicipality(detectedMuni, false)}
                          className="rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-500"
                        >
                          Usar PDM
                        </button>
                      )}
                    </div>
                  )}

                  <div className="relative">
                    <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={muniSearch}
                      onChange={(e) => setMuniSearch(e.target.value)}
                      placeholder="Filtrar concelho ou distrito..."
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500"
                    />
                  </div>

                  <div className="flex gap-2">
                    <select
                      value={selectedMuniId}
                      onChange={(e) => {
                        setAutoFollowMuni(false);
                        const m = MUNICIPALITIES.find(
                          (item) => item.id === e.target.value,
                        );
                        if (m) {
                          applyMunicipality(m, true);
                        }
                      }}
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100"
                    >
                      {filteredMunicipalities.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.district})
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() =>
                        zoomToMunicipality(selectedMuni.center, selectedMuni.name)
                      }
                      title="Centrar no município"
                      className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-emerald-400 ring-1 ring-slate-700 hover:bg-slate-700"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Built-in + Saved municipal endpoints */}
                  {(selectedMuni.endpoints.length > 0 ||
                    (savedMuniEndpoints[selectedMuni.id]?.length ?? 0) > 0) && (
                    <div className="space-y-1.5 pt-1">
                      {(savedMuniEndpoints[selectedMuni.id] || []).map((ep) => (
                        <div
                          key={ep.id}
                          className="flex items-center gap-1 rounded-lg bg-emerald-950/30 ring-1 ring-emerald-500/40"
                        >
                          <button
                            onClick={() => handleSelectPreset(ep)}
                            className="flex min-w-0 flex-1 items-center justify-between px-3 py-2 text-left text-xs transition hover:bg-emerald-900/30"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-emerald-100">
                                {ep.label}
                              </div>
                              <div className="text-[10px] text-emerald-400">
                                Guardado neste município
                              </div>
                            </div>
                            <Plus className="ml-2 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          </button>
                          <button
                            onClick={() =>
                              removeSavedEndpoint(selectedMuni.id, ep.id)
                            }
                            title="Remover guardado"
                            className="px-2 py-2 text-rose-400 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}

                      {selectedMuni.endpoints.map((ep) => (
                        <button
                          key={ep.id}
                          onClick={() => handleSelectPreset(ep)}
                          className="flex w-full items-center justify-between rounded-lg bg-slate-800/80 px-3 py-2 text-left text-xs ring-1 ring-slate-700 transition hover:bg-slate-700"
                        >
                          <div>
                            <div className="font-medium text-slate-100">{ep.label}</div>
                            <div className="text-[10px] text-emerald-400">
                              {ep.category}
                            </div>
                          </div>
                          <Plus className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Automatic SNIG (DGT) PDM discovery button for ANY of the 308 municipalities */}
                  <button
                    onClick={() => void handleSearchSnig(selectedMuni.name)}
                    disabled={snigLoading}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-800 py-2 text-xs font-medium text-emerald-300 ring-1 ring-emerald-500/40 transition hover:bg-slate-700 disabled:opacity-50"
                  >
                    <Search className={`h-3.5 w-3.5 ${snigLoading ? 'animate-pulse' : ''}`} />
                    {snigLoading
                      ? `A procurar PDM de ${selectedMuni.name} no SNIG...`
                      : `Descobrir PDM de ${selectedMuni.name} no SNIG`}
                  </button>

                  {snigError && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-2 text-[11px] text-amber-200">
                      {snigError}{' '}
                      {selectedMuni.geoportalUrl && (
                        <a
                          href={selectedMuni.geoportalUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="underline"
                        >
                          Abrir geoportal municipal
                        </a>
                      )}
                    </div>
                  )}

                  {snigResults.length > 0 && (
                    <div className="space-y-1.5 rounded-lg border border-emerald-500/30 bg-slate-950 p-2">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-400">
                        Serviços WMS encontrados no SNIG ({snigResults.length})
                      </div>
                      <div className="max-h-44 space-y-1 overflow-y-auto pr-1">
                        {snigResults.map((item) => (
                          <button
                            key={item.id}
                            onClick={() => {
                              setCustomWmsUrl(item.wmsUrl);
                              void handleInspectWms(item.wmsUrl, item.title);
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-md bg-slate-900 px-2.5 py-1.5 text-left text-[11px] ring-1 ring-slate-800 hover:bg-slate-800"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium text-slate-100">
                                {item.title}
                              </div>
                              <div className="truncate font-mono text-[10px] text-slate-500">
                                {item.wmsUrl}
                              </div>
                            </div>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                {/* National DGT / SNIT Services */}
                <section className="space-y-1.5 border-t border-slate-800 pt-3">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Serviços Nacionais (DGT / SNIT)
                  </h2>
                  {NATIONAL_DGT_SERVICES.map((ep) => (
                    <button
                      key={ep.id}
                      onClick={() => handleSelectPreset(ep)}
                      className="flex w-full items-center justify-between rounded-lg bg-slate-800/60 px-3 py-2 text-left text-xs ring-1 ring-slate-700/80 transition hover:bg-slate-700"
                    >
                      <span className="font-medium text-slate-200">{ep.label}</span>
                      <Plus className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    </button>
                  ))}
                </section>

                {/* Universal WMS Connector */}
                <section className="space-y-2 border-t border-slate-800 pt-3">
                  <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                    <Globe className="h-3.5 w-3.5 text-emerald-400" />
                    Conetor Universal WMS (Qualquer Município)
                  </h2>
                  <input
                    type="url"
                    value={customWmsUrl}
                    onChange={(e) => setCustomWmsUrl(e.target.value)}
                    placeholder="https://sig.municipio.pt/.../WMSServer"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-100"
                  />
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Não tem o URL WMS?</span>
                    <a
                      href={`https://snig.dgterritorio.gov.pt/rndg/srv/por/catalog.search#/search?any=${encodeURIComponent(`PDM ${selectedMuni.name}`)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-emerald-400 hover:underline"
                    >
                      Procurar PDM {selectedMuni.name} no SNIG (DGT)
                    </a>
                  </div>
                  <button
                    onClick={() => handleInspectWms(customWmsUrl)}
                    disabled={wmsLoading || !customWmsUrl.trim()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${wmsLoading ? 'animate-spin' : ''}`}
                    />
                    {wmsLoading
                      ? 'A consultar GetCapabilities...'
                      : 'Carregar Camadas do PDM'}
                  </button>

                  {wmsError && (
                    <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 p-2.5 text-[11px] text-rose-200">
                      {wmsError}
                    </div>
                  )}

                  {capabilities && (
                    <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950 p-2.5">
                      <div className="text-[11px] font-semibold text-emerald-400">
                        {capabilities.serviceTitle} ({capabilities.layers.length} camadas)
                      </div>
                      <div className="max-h-48 space-y-1 overflow-y-auto pr-1">
                        {capabilities.layers.map((layer) => {
                          const uid = `${capabilities.rawUrl}::${layer.name}`;
                          const isAdded = activeWmsLayers.some((l) => l.uid === uid);
                          return (
                            <label
                              key={uid}
                              className="flex cursor-pointer items-start gap-2 rounded p-1.5 text-xs hover:bg-slate-800/70"
                            >
                              <input
                                type="checkbox"
                                checked={isAdded}
                                onChange={() =>
                                  toggleWmsLayer(
                                    capabilities.rawUrl,
                                    layer.name,
                                    layer.title,
                                    capabilities.version,
                                    layer.crsList,
                                    layer.legendUrl,
                                  )
                                }
                                className="mt-0.5 accent-emerald-500"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="truncate font-medium text-slate-200">
                                  {layer.title}
                                </div>
                                <div className="truncate font-mono text-[10px] text-slate-500">
                                  {layer.name}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </section>

                {/* Active Layers Stack */}
                {activeWmsLayers.length > 0 && (
                  <section className="space-y-2 border-t border-slate-800 pt-3">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Camadas Ativas na Planta
                    </h2>
                    <div className="space-y-2">
                      {activeWmsLayers.map((layer) => (
                        <div
                          key={layer.uid}
                          className="space-y-1.5 rounded-lg bg-slate-800/70 p-2.5 ring-1 ring-slate-700"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-medium text-slate-100">
                              {layer.title}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() =>
                                  setActiveWmsLayers((prev) =>
                                    prev.map((l) =>
                                      l.uid === layer.uid
                                        ? { ...l, visible: !l.visible }
                                        : l,
                                    ),
                                  )
                                }
                                className="rounded p-1 text-slate-300 hover:bg-slate-700"
                              >
                                {layer.visible ? (
                                  <Eye className="h-3.5 w-3.5 text-emerald-400" />
                                ) : (
                                  <EyeOff className="h-3.5 w-3.5 text-slate-500" />
                                )}
                              </button>
                              <button
                                onClick={() =>
                                  setActiveWmsLayers((prev) =>
                                    prev.filter((l) => l.uid !== layer.uid),
                                  )
                                }
                                className="rounded p-1 text-rose-400 hover:bg-slate-700"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-slate-400">Opacidade</span>
                            <input
                              type="range"
                              min={0.1}
                              max={1}
                              step={0.05}
                              value={layer.opacity}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value);
                                setActiveWmsLayers((prev) =>
                                  prev.map((l) =>
                                    l.uid === layer.uid ? { ...l, opacity: val } : l,
                                  ),
                                );
                              }}
                              className="h-1 flex-1 accent-emerald-500"
                            />
                            <span className="w-8 text-right text-[10px] text-slate-300">
                              {Math.round(layer.opacity * 100)}%
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}

            {/* TAB 3: EMITIR PLANTA */}
            {activeTab === 'planta' && (
              <div className="space-y-3">
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-2.5 text-[11px] text-emerald-200">
                  Emissão em conformidade com o RJUE e{' '}
                  <strong>Portaria n.º 71-A/2024</strong> (escala exata, grelha
                  PT-TM06/ETRS89, Norte, escala gráfica e carimbo técnico).
                </div>

                <div className="space-y-2">
                  <label className="block text-[11px] font-medium text-slate-400">
                    Título alternativo (se não detetado automaticamente)
                  </label>
                  <select
                    value={plantaMeta.titulo}
                    onChange={(e) =>
                      setPlantaMeta({ ...plantaMeta, titulo: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100"
                  >
                    <option value="PLANTA DE LOCALIZAÇÃO">PLANTA DE LOCALIZAÇÃO</option>
                    <option value="EXTRATO DA PLANTA DE ORDENAMENTO - PDM">
                      EXTRATO DA PLANTA DE ORDENAMENTO - PDM
                    </option>
                    <option value="EXTRATO DA PLANTA DE CONDICIONANTES - PDM">
                      EXTRATO DA PLANTA DE CONDICIONANTES - PDM
                    </option>
                    <option value="PLANTA DE ENQUADRAMENTO">
                      PLANTA DE ENQUADRAMENTO
                    </option>
                  </select>
                  <p className="text-[10px] text-slate-500">
                    A Folha 1 é sempre &ldquo;PLANTA DE LOCALIZAÇÃO&rdquo; e cada camada
                    PDM recebe o título automático (Ordenamento ou Condicionantes).
                  </p>
                </div>

                {/* Custom Logo Upload */}
                <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-slate-300">
                      Logotipo no Carimbo Técnico (opcional)
                    </span>
                    {logoDataUrl && (
                      <button
                        onClick={() => {
                          setLogoDataUrl(undefined);
                          try {
                            localStorage.removeItem('geoplanta_logo_v1');
                          } catch {
                            // ignore
                          }
                        }}
                        className="text-[10px] text-rose-400 hover:underline"
                      >
                        Remover
                      </button>
                    )}
                  </div>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleLogoUpload(f);
                      e.target.value = '';
                    }}
                  />
                  <div className="flex items-center gap-2">
                    {logoDataUrl && (
                      <img
                        src={logoDataUrl}
                        alt="Logotipo"
                        className="h-9 w-9 rounded bg-white object-contain p-0.5 ring-1 ring-slate-700"
                      />
                    )}
                    <button
                      onClick={() => logoInputRef.current?.click()}
                      className="flex-1 rounded-md bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 ring-1 ring-slate-700 hover:bg-slate-700"
                    >
                      {logoDataUrl ? 'Trocar Logotipo (PNG/JPG)' : 'Carregar Logotipo (PNG/JPG)'}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400">
                      Escala
                    </label>
                    <select
                      value={plantaMeta.escala}
                      onChange={(e) =>
                        setPlantaMeta({
                          ...plantaMeta,
                          escala: Number(e.target.value) as LegalScale,
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs"
                    >
                      <option value={500}>1:500</option>
                      <option value={1000}>1:1.000</option>
                      <option value={2000}>1:2.000</option>
                      <option value={5000}>1:5.000</option>
                      <option value={10000}>1:10.000</option>
                      <option value={25000}>1:25.000</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400">
                      Formato
                    </label>
                    <select
                      value={plantaMeta.formato}
                      onChange={(e) =>
                        setPlantaMeta({
                          ...plantaMeta,
                          formato: e.target.value as PaperFormat,
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs"
                    >
                      <option value="A4">A4</option>
                      <option value="A3">A3</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400">
                      Orientação
                    </label>
                    <select
                      value={plantaMeta.orientacao}
                      onChange={(e) =>
                        setPlantaMeta({
                          ...plantaMeta,
                          orientacao: e.target.value as PaperOrientation,
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs"
                    >
                      <option value="landscape">Paisagem</option>
                      <option value="portrait">Retrato</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={plantaMeta.mostrarGrelha}
                    onChange={(e) =>
                      setPlantaMeta({
                        ...plantaMeta,
                        mostrarGrelha: e.target.checked,
                      })
                    }
                    className="accent-emerald-500"
                  />
                  Incluir grelha métrica PT-TM06 / ETRS89 (EPSG:3763)
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={plantaMeta.umaPaginaPorCamada ?? true}
                    onChange={(e) =>
                      setPlantaMeta({
                        ...plantaMeta,
                        umaPaginaPorCamada: e.target.checked,
                      })
                    }
                    className="accent-emerald-500"
                  />
                  Emitir uma página por cada camada PDM/Condicionantes ativa
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={plantaMeta.incluirPaginaLegenda ?? true}
                    onChange={(e) =>
                      setPlantaMeta({
                        ...plantaMeta,
                        incluirPaginaLegenda: e.target.checked,
                      })
                    }
                    className="accent-emerald-500"
                  />
                  Incluir página final com as legendas oficiais do PDM
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={plantaMeta.incluirOrtofotoSobPdm ?? false}
                    onChange={(e) =>
                      setPlantaMeta({
                        ...plantaMeta,
                        incluirOrtofotoSobPdm: e.target.checked,
                      })
                    }
                    className="accent-emerald-500"
                  />
                  Incluir ortofoto/mapa base por baixo das plantas de PDM
                </label>

                <div className="space-y-2 border-t border-slate-800 pt-3">
                  <input
                    type="text"
                    placeholder="Requerente / Promotor"
                    value={plantaMeta.requerente}
                    onChange={(e) =>
                      setPlantaMeta({ ...plantaMeta, requerente: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    placeholder="Localização / Rua / Lugar"
                    value={plantaMeta.localizacao}
                    onChange={(e) =>
                      setPlantaMeta({ ...plantaMeta, localizacao: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Freguesia"
                      value={plantaMeta.freguesia}
                      onChange={(e) =>
                        setPlantaMeta({ ...plantaMeta, freguesia: e.target.value })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      placeholder="Concelho"
                      value={plantaMeta.concelho}
                      onChange={(e) =>
                        setPlantaMeta({ ...plantaMeta, concelho: e.target.value })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Artigo Matricial"
                      value={plantaMeta.artigoMatricial}
                      onChange={(e) =>
                        setPlantaMeta({
                          ...plantaMeta,
                          artigoMatricial: e.target.value,
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      placeholder="Descrição Predial (CRP)"
                      value={plantaMeta.descricaoPredial}
                      onChange={(e) =>
                        setPlantaMeta({
                          ...plantaMeta,
                          descricaoPredial: e.target.value,
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Técnico Responsável"
                      value={plantaMeta.tecnico}
                      onChange={(e) =>
                        setPlantaMeta({ ...plantaMeta, tecnico: e.target.value })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      placeholder="N.º Processo / Ref."
                      value={plantaMeta.processo}
                      onChange={(e) =>
                        setPlantaMeta({ ...plantaMeta, processo: e.target.value })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <input
                    type="text"
                    placeholder="Observações"
                    value={plantaMeta.observacoes}
                    onChange={(e) =>
                      setPlantaMeta({ ...plantaMeta, observacoes: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs"
                  />
                </div>

                {pdfError && (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 p-2.5 text-xs text-rose-200">
                    {pdfError}
                  </div>
                )}

                <div className="space-y-2 pt-2">
                  <button
                    onClick={() => void handleGeneratePlanta('pdf')}
                    disabled={generatingPdf}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-xs font-semibold text-white shadow-lg shadow-emerald-950/50 transition hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <FileDown className="h-4 w-4" />
                    {generatingPdf
                      ? 'A gerar Planta de Localização...'
                      : 'Emitir Planta de Localização (PDF)'}
                  </button>
                  <button
                    onClick={() => void handleGeneratePlanta('png')}
                    disabled={generatingPdf}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-800 py-2 text-xs font-medium text-slate-200 ring-1 ring-slate-700 transition hover:bg-slate-700 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Exportar Imagem do Mapa (PNG)
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* Map Area */}
        <main className="relative min-w-0 flex-1">
          <MapWorkspace
            baseMap={baseMap}
            activeWmsLayers={activeWmsLayers}
            drawMode={drawMode}
            multiPolygonMode={multiPolygonMode}
            parcelFeatures={parcelFeatures}
            onParcelChange={setParcelFeatures}
            onMapReady={(m) => {
              mapRef.current = m;
            }}
            onCursorMove={(etrs, wgs) => {
              setCursorEtrs(etrs);
              setCursorWgs(wgs);
            }}
            onViewMoveEnd={handleViewMoveEnd}
            onDrawModeChange={setDrawMode}
          />

          {/* Floating Bottom Coordinate Bar */}
          <div className="pointer-events-none absolute bottom-3 right-3 flex flex-wrap items-center gap-3 rounded-lg border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-[11px] text-slate-200 shadow-lg backdrop-blur">
            <span className="font-semibold text-emerald-400">
              PT-TM06 / ETRS89 (EPSG:3763)
            </span>
            <span className="font-mono">
              M: {formatNumberPT(cursorEtrs[0])} m | P: {formatNumberPT(cursorEtrs[1])} m
            </span>
            <span className="hidden text-slate-500 sm:inline">|</span>
            <span className="hidden font-mono text-slate-400 sm:inline">
              WGS84: {cursorWgs[1].toFixed(5)}°, {cursorWgs[0].toFixed(5)}°
            </span>
          </div>
        </main>
      </div>
    </div>
  );
}
