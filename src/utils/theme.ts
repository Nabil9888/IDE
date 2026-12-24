import type { IdeTheme } from '../../shared/types';

export interface ThemeTokens {
  appBg: string;
  panelBg: string;
  panelAltBg: string;
  editorBg: string;
  border: string;
  text: string;
  muted: string;
  faint: string;
  hover: string;
  activeTab: string;
  accent: string;
  accentText: string;
  inputBg: string;
  danger: string;
  success: string;
  warning: string;
}

export const THEMES: Record<IdeTheme, ThemeTokens> = {
  dark: {
    appBg: 'bg-[#0b0e14]',
    panelBg: 'bg-[#11151f]',
    panelAltBg: 'bg-[#161c29]',
    editorBg: 'bg-[#0d1117]',
    border: 'border-[#232b3d]',
    text: 'text-zinc-100',
    muted: 'text-zinc-400',
    faint: 'text-zinc-500',
    hover: 'hover:bg-white/5',
    activeTab: 'bg-[#1a2233] text-white',
    accent: 'bg-violet-600 hover:bg-violet-500 text-white',
    accentText: 'text-violet-400',
    inputBg: 'bg-[#0b0e14]',
    danger: 'text-red-400',
    success: 'text-emerald-400',
    warning: 'text-amber-400',
  },
  light: {
    appBg: 'bg-[#f3f4f6]',
    panelBg: 'bg-white',
    panelAltBg: 'bg-zinc-50',
    editorBg: 'bg-white',
    border: 'border-zinc-200',
    text: 'text-zinc-900',
    muted: 'text-zinc-600',
    faint: 'text-zinc-400',
    hover: 'hover:bg-zinc-100',
    activeTab: 'bg-white text-zinc-900 shadow-sm',
    accent: 'bg-violet-600 hover:bg-violet-500 text-white',
    accentText: 'text-violet-600',
    inputBg: 'bg-white',
    danger: 'text-red-600',
    success: 'text-emerald-600',
    warning: 'text-amber-600',
  },
  contrast: {
    appBg: 'bg-black',
    panelBg: 'bg-black',
    panelAltBg: 'bg-zinc-950',
    editorBg: 'bg-black',
    border: 'border-yellow-400',
    text: 'text-white',
    muted: 'text-yellow-100',
    faint: 'text-yellow-200/70',
    hover: 'hover:bg-yellow-400/20',
    activeTab: 'bg-yellow-400 text-black font-semibold',
    accent: 'bg-yellow-400 hover:bg-yellow-300 text-black font-semibold',
    accentText: 'text-yellow-300',
    inputBg: 'bg-black',
    danger: 'text-red-300',
    success: 'text-emerald-300',
    warning: 'text-yellow-300',
  },
};

export function monacoThemeFor(theme: IdeTheme): string {
  if (theme === 'light') return 'vs';
  if (theme === 'contrast') return 'aether-contrast';
  return 'aether-dark';
}
