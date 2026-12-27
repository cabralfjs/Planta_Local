export type BaseMapId = 'osm' | 'satellite' | 'topo';

export interface PdmEndpointPreset {
  id: string;
  label: string;
  category: 'Ordenamento' | 'Condicionantes' | 'Base Cartográfica' | 'Nacional (DGT/SNIT)';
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
 * Routed through `/api/wms-proxy` to resolve CORS and HTTP->HTTPS mixed content.
 */
export const NATIONAL_DGT_SERVICES: PdmEndpointPreset[] = [
  {
    id: 'dgt-srup',
    label: 'DGT / SNIT — Servidões e Restrições de Utilidade Pública (SRUP)',
    category: 'Nacional (DGT/SNIT)',
    wmsUrl: 'http://servicos.dgterritorio.pt/SDISNITWMSSRUP/wmservice.aspx',
    version: '1.3.0',
    preferredCrs: 'EPSG:3763',
  },
  {
    id: 'dgt-equipamentos',
    label: 'DGT / SNIT — Equipamentos e Infraestruturas (GEOEQUIPE)',
    category: 'Nacional (DGT/SNIT)',
    wmsUrl: 'http://servicos.dgterritorio.pt/SDISNITWMSGEOEQUIPE/wmservice.aspx',
    version: '1.3.0',
    preferredCrs: 'EPSG:3763',
  },
];

/**
 * Directory of Portuguese Municipalities with pre-configured PDM WMS endpoints
 * and Geoportal references. Users can also connect to ANY of the 308 municipalities
 * by entering its WMS URL in the Universal PDM Connector.
 */
export const MUNICIPALITIES: MunicipalityPreset[] = [
  {
    id: 'sintra',
    name: 'Sintra',
    district: 'Lisboa',
    center: [-9.3817, 38.8029],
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
  {
    id: 'lisboa',
    name: 'Lisboa',
    district: 'Lisboa',
    center: [-9.1393, 38.7223],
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
  {
    id: 'porto',
    name: 'Porto',
    district: 'Porto',
    center: [-8.6291, 41.1579],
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
  {
    id: 'cascais',
    name: 'Cascais',
    district: 'Lisboa',
    center: [-9.4215, 38.6979],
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
  {
    id: 'oeiras',
    name: 'Oeiras',
    district: 'Lisboa',
    center: [-9.3106, 38.691],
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
  {
    id: 'almada',
    name: 'Almada',
    district: 'Setúbal',
    center: [-9.1569, 38.679],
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
  {
    id: 'loures',
    name: 'Loures',
    district: 'Lisboa',
    center: [-9.1667, 38.8309],
    geoportalUrl: 'https://www.cm-loures.pt/',
    endpoints: [],
  },
  {
    id: 'braga',
    name: 'Braga',
    district: 'Braga',
    center: [-8.4265, 41.5454],
    geoportalUrl: 'https://sigportal.cm-braga.pt/WebSIGBraga/',
    endpoints: [],
  },
  {
    id: 'coimbra',
    name: 'Coimbra',
    district: 'Coimbra',
    center: [-8.4103, 40.2033],
    geoportalUrl: 'https://sig.cm-coimbra.pt/',
    endpoints: [],
  },
  {
    id: 'matosinhos',
    name: 'Matosinhos',
    district: 'Porto',
    center: [-8.689, 41.1821],
    geoportalUrl: 'https://infosig.cm-matosinhos.pt/',
    endpoints: [],
  },
  {
    id: 'gaia',
    name: 'Vila Nova de Gaia',
    district: 'Porto',
    center: [-8.6118, 41.1239],
    geoportalUrl: 'https://sig.cm-gaia.pt/',
    endpoints: [],
  },
  {
    id: 'aveiro',
    name: 'Aveiro',
    district: 'Aveiro',
    center: [-8.6538, 40.6405],
    geoportalUrl: 'https://smiga.cm-aveiro.pt/',
    endpoints: [],
  },
  {
    id: 'setubal',
    name: 'Setúbal',
    district: 'Setúbal',
    center: [-8.8882, 38.5244],
    geoportalUrl: 'https://www.mun-setubal.pt/',
    endpoints: [],
  },
  {
    id: 'leiria',
    name: 'Leiria',
    district: 'Leiria',
    center: [-8.8071, 39.7436],
    geoportalUrl: 'https://sig.cm-leiria.pt/',
    endpoints: [],
  },
  {
    id: 'viseu',
    name: 'Viseu',
    district: 'Viseu',
    center: [-7.9122, 40.6566],
    geoportalUrl: 'https://www.cm-viseu.pt/',
    endpoints: [],
  },
  {
    id: 'evora',
    name: 'Évora',
    district: 'Évora',
    center: [-7.9135, 38.5714],
    geoportalUrl: 'https://www.cm-evora.pt/',
    endpoints: [],
  },
  {
    id: 'faro',
    name: 'Faro',
    district: 'Faro',
    center: [-7.9304, 37.0194],
    geoportalUrl: 'https://www.cm-faro.pt/',
    endpoints: [],
  },
  {
    id: 'funchal',
    name: 'Funchal',
    district: 'Madeira',
    center: [-16.9241, 32.6669],
    geoportalUrl: 'https://www.funchal.pt/',
    endpoints: [],
  },
  {
    id: 'ponta-delgada',
    name: 'Ponta Delgada',
    district: 'Açores',
    center: [-25.6756, 37.7412],
    geoportalUrl: 'https://www.cm-pontadelgada.pt/',
    endpoints: [],
  },
];
