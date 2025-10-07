// Centralized Theme Tokens (Semantic) for TIKO Platform
// Each theme defines semantic roles rather than raw colors so components can remain stable
// and visually consistent across redesign iterations.
// NOTE: Keep values in sync with CSS fallbacks in globals.css. Prefer CSS variables already
// declared there; introduce new hex values only when a semantic role is missing.

export const SEMANTIC_TOKENS = {
  // Core semantic roles consumed by components
  // brandGradient is provided as a convenience for inline styles (fallback to CSS var gradient).
  baseRoles: [
    'pageBg','surfaceBg','surfaceBorder','surfaceText','textPrimary','textSecondary',
    'interactive','cta','danger','warning','success','info','focusRing',
    'gradientFrom','gradientVia','gradientTo','brandGradient',
    'scoreHigh','scoreMedium','scoreLow','badgeProvenanceBg','badgeProvenanceText'
  ],
  themes: {
    black: {
      pageBg: '#000000',
      surfaceBg: '#1a1a1a',
      surfaceBorder: 'rgba(255,255,255,0.10)',
      surfaceText: '#e5e5e5',
      textPrimary: '#ffffff',
      textSecondary: '#b3b3b3',
      interactive: 'var(--tiko-interactive, #00CFFF)',
      cta: 'var(--tiko-action, #FF00CC)',
      danger: '#ef4444',
      warning: '#f59e0b',
      success: '#10b981',
      info: '#3b82f6',
      focusRing: '#FF00CC',
      gradientFrom: '#00CFFF',
      gradientVia: '#8B5CF6',
      gradientTo: '#FF00CC',
      brandGradient: 'linear-gradient(135deg,#00CFFF 0%,#8B5CF6 55%,#FF00CC 100%)',
      scoreHigh: '#FF00CC',
      scoreMedium: '#00CFFF',
      scoreLow: '#6366f1',
      badgeProvenanceBg: 'rgba(255,0,204,0.12)',
      badgeProvenanceText: '#FF00CC'
    },
    dark: {
      pageBg: '#0D0C1D',
      surfaceBg: '#1d1f27',
      surfaceBorder: 'rgba(255,255,255,0.10)',
      surfaceText: '#dddddd',
      textPrimary: '#f5f5f5',
      textSecondary: '#9ca3af',
      interactive: '#00CFFF',
      cta: '#FF00CC',
      danger: '#ef4444',
      warning: '#f59e0b',
      success: '#10b981',
      info: '#3b82f6',
      focusRing: '#FF00CC',
      gradientFrom: '#00CFFF',
      gradientVia: '#6610f2',
      gradientTo: '#FF00CC',
      brandGradient: 'linear-gradient(135deg,#00CFFF,#6610f2 60%,#FF00CC)',
      scoreHigh: '#FF00CC',
      scoreMedium: '#00CFFF',
      scoreLow: '#6366f1',
      badgeProvenanceBg: 'rgba(255,0,204,0.12)',
      badgeProvenanceText: '#FF00CC'
    },
    white: {
      pageBg: '#EFEFF2',
      surfaceBg: '#FAFAFD',
      surfaceBorder: 'transparent',
      surfaceText: '#111111',
      textPrimary: '#111111',
      textSecondary: '#333333',
      interactive: '#0099CC',
      cta: '#CC0099',
      danger: '#dc2626',
      warning: '#b45309',
      success: '#059669',
      info: '#2563eb',
      focusRing: '#CC0099',
      gradientFrom: '#00CFFF',
      gradientVia: '#8B5CF6',
      gradientTo: '#FF00CC',
      brandGradient: 'linear-gradient(135deg,#00CFFF,#8B5CF6 55%,#FF00CC)',
      scoreHigh: '#FF00CC',
      scoreMedium: '#00CFFF',
      scoreLow: '#6366f1',
      badgeProvenanceBg: 'rgba(0,0,0,0.06)',
      badgeProvenanceText: '#111111'
    },
    neon: {
      pageBg: '#0b0113',
      surfaceBg: '#1e0237',
      surfaceBorder: 'rgba(255,255,255,0.25)',
      surfaceText: '#e6f7ff',
      textPrimary: '#e6f7ff',
      textSecondary: '#a5f3fc',
      interactive: '#00FFFF',
      cta: '#FF00FF',
      danger: '#fb7185',
      warning: '#fbbf24',
      success: '#34d399',
      info: '#38bdf8',
      focusRing: '#FF00FF',
      gradientFrom: '#00FFFF',
      gradientVia: '#8B5CF6',
      gradientTo: '#FF00CC',
      brandGradient: 'linear-gradient(135deg,#00FFFF,#8B5CF6 55%,#FF00CC)',
      scoreHigh: '#FF00CC',
      scoreMedium: '#00FFFF',
      scoreLow: '#6366f1',
      badgeProvenanceBg: 'rgba(0,255,255,0.12)',
      badgeProvenanceText: '#00FFFF'
    },
    purple: {
      pageBg: '#0d0517',
      surfaceBg: '#2b1048',
      surfaceBorder: 'rgba(255,255,255,0.25)',
      surfaceText: '#f8fafc',
      textPrimary: '#f8fafc',
      textSecondary: '#c7d2fe',
      interactive: '#8B5CF6',
      cta: '#FF00CC',
      danger: '#f87171',
      warning: '#fbbf24',
      success: '#10b981',
      info: '#6366f1',
      focusRing: '#8B5CF6',
      gradientFrom: '#8B5CF6',
      gradientVia: '#FF00CC',
      gradientTo: '#ff6ec7',
      brandGradient: 'linear-gradient(135deg,#8B5CF6,#FF00CC 60%,#ff6ec7)',
      scoreHigh: '#FF00CC',
      scoreMedium: '#8B5CF6',
      scoreLow: '#6366f1',
      badgeProvenanceBg: 'rgba(139,92,246,0.15)',
      badgeProvenanceText: '#c4b5fd'
    }
  }
};

// Helper to apply CSS custom properties for the active theme.
export function applyThemeTokens(theme) {
  if (typeof document === 'undefined') return;
  const tokens = SEMANTIC_TOKENS.themes[theme];
  if (!tokens) return;
  const root = document.documentElement;
  Object.entries(tokens).forEach(([k,v]) => {
    root.style.setProperty(`--semantic-${k}`, v);
  });
}
