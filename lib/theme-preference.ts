export type ThemePreference = 'dark' | 'light';

const THEME_KEY = 'cortex.theme';
const THEME_COOKIE_PATTERN = /(?:^|;\s*)cortex\.theme=(dark|light)(?:;|$)/;
// Chromium caps cookie lifetime at 400 days; every launch writes it again.
const THEME_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

// localStorage is scoped to the origin, which includes the port, and the
// packaged app moves to the next free port when its first choice is busy. A
// cookie is scoped to the host, so it is the copy that survives a port change.
// localStorage remains the fallback for choices saved before the cookie existed.
export function readThemePreference(): ThemePreference | null {
  try {
    const fromCookie = document.cookie.match(THEME_COOKIE_PATTERN)?.[1];
    if (fromCookie === 'dark' || fromCookie === 'light') return fromCookie;
  } catch {
    // Fall through to localStorage.
  }
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'dark' || saved === 'light' ? saved : null;
  } catch {
    return null;
  }
}

export function writeThemePreference(theme: ThemePreference): void {
  try {
    document.cookie = `${THEME_KEY}=${theme}; path=/; max-age=${THEME_COOKIE_MAX_AGE_SECONDS}; SameSite=Lax`;
  } catch {
    // The theme still applies for this session.
  }
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // The theme still applies for this session.
  }
}

// Inlined into the pre-paint script, so it must stay in step with
// readThemePreference (theme-preference.test.ts runs both over the same inputs).
export const themeInitSnippet = `try{var t=document.cookie.match(${THEME_COOKIE_PATTERN.toString()});if((t?t[1]:localStorage.getItem('${THEME_KEY}'))==='light'){document.documentElement.classList.add('theme-light');}}catch(e){}`;
