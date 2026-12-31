import { ALL_308_MUNICIPALITIES } from './portugalMunicipalities';

export type BaseMapId = 'osm' | 'satellite' | 'topo';

export interface PdmEndpointPreset {
  id: string;
  label: string;
  category:
    | 'Ordenamento'
    | 'Condicionantes'
    | 'Base Cartográfica'
    | 'Nacional (DGT/SNIT)';
  wmsUrl: string;
  defaultLayers?: string;
  version?: '1.1.1' | '1.3.0';
  preferredCrs?: string;
}

export interface MunicipalityPreset {
  id: string;
  name: string;
  district: string;
  /** [longitude, latitude] in WGS84 for quick map centering */
  center: [number, number];
  geoportalUrl?: string;
  endpoints: PdmEndpointPreset[];
}

/**
 * National DGT / SNIT services covering Portugal Continental.
 * Uses the modern HTTPS GeoServer endpoints on `*.dgterritorio.gov.pt`.
 * Routed through `/api/wms-proxy` to resolve CORS and enable clean PDF/PNG export.
 */
export const NATIONAL_DGT_SERVICES: PdmEndpointPreset[] = [
  {
    id: 'dgt-caop',
    label: 'DGT — CAOP Continente (Limites Administrativos / Concelhos e Freguesias)',
    category: 'Nacional (DGT/SNIT)',
    wmsUrl: 'https://geo2.dgterritorio.gov.pt/geoserver/caop_continente/wms',
    version: '1.3.0',
    preferredCrs: 'EPSG:3763',
  },
  {
    id: 'dgt-cos',
    label: 'DGT — COS-S2 (Carta de Uso e Ocupação do Solo)',
    category: 'Nacional (DGT/SNIT)',
    wmsUrl: 'https://geo2.dgterritorio.gov.pt/geoserver/COS-S2/wms',
    version: '1.3.0',
    preferredCrs: 'EPSG:3763',
  },
  {
    id: 'dgt-maf',
    label: 'DGT — MAF (Carta Agrícola e Florestal)',
    category: 'Nacional (DGT/SNIT)',
    wmsUrl: 'https://geo2.dgterritorio.gov.pt/geoserver/maf/wms',
    version: '1.3.0',
    preferredCrs: 'EPSG:3763',
  },
  {
    id: 'dgt-ortosat',
    label: 'DGT — OrtoSat 2023 (Ortofotomapas Oficiais)',
    category: 'Nacional (DGT/SNIT)',
    wmsUrl: 'https://ortos.dgterritorio.gov.pt/wms/ortosat2023',
    version: '1.3.0',
    preferredCrs: 'EPSG:3763',
  },
  {
    id: 'dgt-srup',
    label: 'DGT / SNIT — SRUP (Servidões e Restrições de Utilidade Pública — legado HTTP)',
    category: 'Nacional (DGT/SNIT)',
    wmsUrl: 'http://servicos.dgterritorio.pt/SDISNITWMSSRUP/wmservice.aspx',
    version: '1.3.0',
    preferredCrs: 'EPSG:3763',
  },
];

const KNOWN_MUNICIPAL_SIG: Record<
  string,
  { geoportalUrl?: string; endpoints: PdmEndpointPreset[] }
> = {
  Sintra: {
    geoportalUrl: 'https://sig.cm-sintra.pt/',
    endpoints: [
      {
        id: 'sintra-ordenamento',
        label: 'PDM Sintra — Planta de Ordenamento',
        category: 'Ordenamento',
        wmsUrl:
          'https://sig.cm-sintra.pt/arcgis/services/WMS_Inspire/WMS_PDM20_Ordenamento/MapServer/WMSServer',
        version: '1.3.0',
        preferredCrs: 'EPSG:3763',
      },
      {
        id: 'sintra-condicionantes',
        label: 'PDM Sintra — Planta de Condicionantes',
        category: 'Condicionantes',
        wmsUrl:
          'https://sig.cm-sintra.pt/arcgis/services/WMS_Inspire/WMS_PDM20_Condicionantes/MapServer/WMSServer',
        version: '1.3.0',
        preferredCrs: 'EPSG:3763',
      },
      {
        id: 'sintra-base',
        label: 'CM Sintra — Base Cartográfica Simplificada',
        category: 'Base Cartográfica',
        wmsUrl:
          'https://sig.cm-sintra.pt/arcgis/services/WMS_Inspire/WMS_BCartografica/MapServer/WMSServer',
        version: '1.3.0',
        preferredCrs: 'EPSG:3763',
      },
    ],
  },
  Lisboa: {
    geoportalUrl: 'https://lisboagis-cml.lisboa.pt/',
    endpoints: [
      {
        id: 'lisboa-pdm-ord',
        label: 'PDM Lisboa — Planta de Ordenamento (Qualificação do Solo)',
        category: 'Ordenamento',
        wmsUrl:
          'https://services.arcgis.com/1dSrzFeVLki5J3wK/arcgis/services/PDM_Qualificacao_Solo/MapServer/WMSServer',
        version: '1.3.0',
        preferredCrs: 'EPSG:3857',
      },
    ],
  },
  Porto: {
    geoportalUrl: 'https://mipweb.cm-porto.pt/',
    endpoints: [
      {
        id: 'porto-pdm',
        label: 'PDM Porto — Carta de Qualificação do Solo',
        category: 'Ordenamento',
        wmsUrl:
          'https://mipweb.cm-porto.pt/arcgis/services/PDM/PDM_Ordenamento/MapServer/WMSServer',
        version: '1.3.0',
        preferredCrs: 'EPSG:3763',
      },
    ],
  },
  Cascais: {
    geoportalUrl: 'https://geocascais.cascais.pt/',
    endpoints: [
      {
        id: 'cascais-pdm',
        label: 'PDM Cascais — Ordenamento e Condicionantes',
        category: 'Ordenamento',
        wmsUrl:
          'https://geocascais.cascais.pt/arcgis/services/PDM/PDM_Cascais/MapServer/WMSServer',
        version: '1.3.0',
        preferredCrs: 'EPSG:3763',
      },
    ],
  },
  Oeiras: {
    geoportalUrl: 'https://geoportal.cm-oeiras.pt/',
    endpoints: [
      {
        id: 'oeiras-pdm',
        label: 'PDM Oeiras — Planta de Ordenamento',
        category: 'Ordenamento',
        wmsUrl:
          'https://sig.cm-oeiras.pt/arcgis/services/PDM/PDM_Ordenamento/MapServer/WMSServer',
        version: '1.3.0',
        preferredCrs: 'EPSG:3763',
      },
    ],
  },
  Almada: {
    geoportalUrl: 'https://geoinformacao.cm-almada.pt/',
    endpoints: [
      {
        id: 'almada-pdm',
        label: 'PDM Almada — Ordenamento',
        category: 'Ordenamento',
        wmsUrl:
          'https://sig.cm-almada.pt/arcgis/services/PDM/PDM_Ordenamento/MapServer/WMSServer',
        version: '1.3.0',
        preferredCrs: 'EPSG:3763',
      },
    ],
  },
  Braga: { geoportalUrl: 'https://sigportal.cm-braga.pt/WebSIGBraga/', endpoints: [] },
  Coimbra: { geoportalUrl: 'https://sig.cm-coimbra.pt/', endpoints: [] },
  Matosinhos: { geoportalUrl: 'https://infosig.cm-matosinhos.pt/', endpoints: [] },
  'Vila Nova de Gaia': { geoportalUrl: 'https://sig.cm-gaia.pt/', endpoints: [] },
  Aveiro: { geoportalUrl: 'https://smiga.cm-aveiro.pt/', endpoints: [] },
  Leiria: { geoportalUrl: 'https://sig.cm-leiria.pt/', endpoints: [] },
  Loures: { geoportalUrl: 'https://www.cm-loures.pt/', endpoints: [] },
  Faro: { geoportalUrl: 'https://www.cm-faro.pt/', endpoints: [] },
  Setúbal: { geoportalUrl: 'https://www.mun-setubal.pt/', endpoints: [] },
  Évora: { geoportalUrl: 'https://www.cm-evora.pt/', endpoints: [] },
  Viseu: { geoportalUrl: 'https://www.cm-viseu.pt/', endpoints: [] },
  Funchal: { geoportalUrl: 'https://www.funchal.pt/', endpoints: [] },
  'Ponta Delgada': { geoportalUrl: 'https://www.cm-pontadelgada.pt/', endpoints: [] },
};

function toSlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

/**
 * Complete directory of all 308 Portuguese municipalities (Continente, Madeira e Açores),
 * sorted alphabetically in Portuguese.
 */
export const MUNICIPALITIES: MunicipalityPreset[] = ALL_308_MUNICIPALITIES.map(
  (m) => {
    const known = KNOWN_MUNICIPAL_SIG[m.name];
    return {
      id: toSlug(m.name),
      name: m.name,
      district: m.district,
      center: m.center,
      geoportalUrl: known?.geoportalUrl,
      endpoints: known?.endpoints ?? [],
    };
  },
).sort((a, b) => a.name.localeCompare(b.name, 'pt-PT'));

/**
 * Finds the nearest Portuguese municipality to a given [longitude, latitude] in WGS84.
 */
export function findNearestMunicipality(
  lon: number,
  lat: number,
): MunicipalityPreset {
  let best = MUNICIPALITIES[0];
  let bestDist = Infinity;

  for (const m of MUNICIPALITIES) {
    const dLon = (m.center[0] - lon) * Math.cos((lat * Math.PI) / 180);
    const dLat = m.center[1] - lat;
    const distSq = dLon * dLon + dLat * dLat;
    if (distSq < bestDist) {
      bestDist = distSq;
      best = m;
    }
  }
  return best;
}
