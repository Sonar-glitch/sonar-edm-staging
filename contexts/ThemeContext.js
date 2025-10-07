import React, { createContext, useContext, useState, useEffect, useMemo } from 'react';
import { SEMANTIC_TOKENS, applyThemeTokens } from './themeTokens';

// Available themes
export const THEMES = {
  DARK: 'dark',
  BLACK: 'black',
  NEON: 'neon',
  PURPLE: 'purple',
  MINIMAL: 'minimal',
  WHITE: 'white'
};

// Theme context
const ThemeContext = createContext();

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(THEMES.BLACK);
  
  // Load theme from localStorage on mount
  useEffect(() => {
    const savedTheme = localStorage.getItem('sonarTheme');
    const allowed = new Set(Object.values(THEMES));
    if (savedTheme && allowed.has(savedTheme)) {
      setTheme(savedTheme);
      document.documentElement.setAttribute('data-theme', savedTheme);
      applyThemeTokens(savedTheme);
    } else {
      // Default to black theme for optimal contrast/readability
      document.documentElement.setAttribute('data-theme', THEMES.BLACK);
      applyThemeTokens(THEMES.BLACK);
    }
  }, []);
  
  // Update theme
  const changeTheme = (requested) => {
    // Normalize synonyms coming from UI
    const map = {
      dark: THEMES.DARK,
      black: THEMES.BLACK,
      neon: THEMES.NEON,
      purple: THEMES.PURPLE,
      hypnotic: THEMES.PURPLE,
      minimal: THEMES.DARK,
      white: THEMES.WHITE
    };
    const newTheme = map[requested] || requested;
    if (Object.values(THEMES).includes(newTheme)) {
      setTheme(newTheme);
      localStorage.setItem('sonarTheme', newTheme);
      document.documentElement.setAttribute('data-theme', newTheme);
      applyThemeTokens(newTheme);

      // Also save to API if available
      try {
        fetch('/api/user/update-theme', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ theme: newTheme }),
        }).catch(() => {});
      } catch {}
    }
  };
  
  // Memoize current semantic tokens for consumers (so components can use JS tokens if desired)
  const tokens = useMemo(() => {
    return SEMANTIC_TOKENS.themes[theme] || SEMANTIC_TOKENS.themes.black;
  }, [theme]);

  return (
    <ThemeContext.Provider value={{ theme, changeTheme, tokens }}>
      {children}
    </ThemeContext.Provider>
  );
}

// Custom hook to use the theme context
export function useTheme() {
  const context = useContext(ThemeContext);
  // During Next.js prerender/build, components might be evaluated outside _app wrappers.
  // Gracefully provide a no-op fallback instead of throwing to avoid build failures.
  if (!context) {
    return {
      theme: THEMES.NEON,
      changeTheme: () => {},
      tokens: SEMANTIC_TOKENS.themes.neon
    };
  }
  return context;
}
