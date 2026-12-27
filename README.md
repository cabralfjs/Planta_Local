# GeoPlanta PT — Plantas de Localização & PDM Municipais

Aplicação web preparada para **Cloudflare Workers (Static Assets)** para desenhar ou importar polígonos georreferenciados (KML, KMZ, GeoJSON, GPX, Shapefile `.zip`, DXF ou lista de coordenadas) e emitir **Plantas de Localização** em conformidade com o RJUE e a **Portaria n.º 71-A/2024** em Portugal (**PT-TM06 / ETRS89 — EPSG:3763**).

## Funcionalidades Principais

- **Projeção Oficial Portuguesa (`EPSG:3763`)**: Mapa interativo e cálculos geométricos (área, perímetro, centroide e grelha métrica) em PT-TM06 / ETRS89, com conversão automática a partir de WGS84 (`EPSG:4326`), Datum Lisboa (`EPSG:20790`) e Datum 73 (`EPSG:27493`).
- **Desenho e Importação**:
  - Desenho de polígonos e retângulos diretamente no mapa + edição de vértices.
  - Importação de **KML**, **KMZ**, **GeoJSON**, **GPX**, **Shapefile (`.zip`)**, **DXF** (`LWPOLYLINE`) e colagem manual de coordenadas.
  - Exportação da parcela em KML e GeoJSON (`EPSG:3763`).
- **Ligação Direta aos PDM Municipais e DGT/SNIT**:
  - Diretório de municípios portugueses e serviços nacionais DGT/SNIT (SRUP, Equipamentos).
  - **Conetor Universal WMS (`GetCapabilities`)**: cole o URL WMS de qualquer um dos 308 municípios para descobrir e sobrepor automaticamente as camadas de Ordenamento, Condicionantes, RAN, REN, etc.
  - **Proxy CORS no Cloudflare Worker (`/api/wms-proxy`)**: resolve bloqueios CORS e *mixed-content* (HTTP/HTTPS) dos servidores SIG municipais e permite exportar o mapa composto para PDF/PNG sem erro de *tainted canvas*.
- **Emissão de Planta de Localização (PDF / PNG)**:
  - Escalas legais exatas: `1:500`, `1:1.000`, `1:2.000`, `1:5.000`, `1:10.000`, `1:25.000`.
  - Formatos `A4` e `A3` (Paisagem ou Retrato).
  - Grelha de coordenadas métricas ETRS89, Seta de Norte, Escala Gráfica e Numérica, Legenda e Carimbo Técnico completo.

## Desenvolvimento Local

```bash
npm install
npm run dev
```

## Publicação no Cloudflare

```bash
npm run build
npx wrangler deploy
```
