/// <reference types="vite/client" />

declare module 'shpjs' {
  export default function shp(
    buffer: ArrayBuffer,
  ): Promise<Record<string, unknown> | Record<string, unknown>[]>;
}
