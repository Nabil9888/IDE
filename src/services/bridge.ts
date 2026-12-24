import type { AetherApi } from '../../shared/types';
import { createWebAdapter } from './webAdapter';

let cached: AetherApi | null = null;

export function getApi(): AetherApi {
  if (cached) return cached;
  cached = window.aether ?? createWebAdapter();
  return cached;
}

export function isDesktop(): boolean {
  return Boolean(window.aether);
}
