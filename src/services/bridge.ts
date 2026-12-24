import type { AetherApi } from '../../shared/types';
import { createWebAdapter } from './webAdapter';

let cached: AetherApi | null = null;

/**
 * Single access point to the platform API. Inside Electron this returns the
 * preload-exposed `window.aether`; in a plain browser it returns the
 * persistent browser-workspace adapter. Components must never touch `window.aether`
 * or Node/Electron APIs directly.
 */
export function getApi(): AetherApi {
  if (cached) return cached;
  cached = window.aether ?? createWebAdapter();
  return cached;
}

export function isDesktop(): boolean {
  return Boolean(window.aether);
}
