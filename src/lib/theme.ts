/**
 * theme.ts — Tema claro/escuro da Victoria IA.
 *
 * - Guardado em localStorage ("victoria-theme").
 * - Na primeira visita, respeita a preferência do sistema
 *   (prefers-color-scheme).
 * - O script inline no <head> (__root.tsx) aplica a classe antes da
 *   primeira pintura para não haver flash do tema errado.
 */

export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "victoria-theme";

export function getSystemTheme(): Theme {
  if (typeof window === "undefined" || !window.matchMedia) return "dark";
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function getStoredTheme(): Theme | null {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "dark" || stored === "light") return stored;
  } catch {
    /* armazenamento indisponível */
  }
  return null;
}

export function getInitialTheme(): Theme {
  return getStoredTheme() ?? getSystemTheme();
}

/** Aplica o tema ao <html> (classe .dark = escuro; sem classe = claro). */
export function applyTheme(theme: Theme): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", theme === "dark");
}

export function persistTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* armazenamento indisponível */
  }
}
