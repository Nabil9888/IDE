/// <reference types="vite/client" />

declare module '*?worker' {
  const workerConstructor: new () => Worker;
  export default workerConstructor;
}

import type { AetherApi } from '../shared/types';

declare global {
  interface Window {
    /** Present only inside Electron (exposed by the preload bridge). */
    aether?: AetherApi;
  }
}
