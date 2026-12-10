import { loadSettings } from './settings';

/** Server-side switch for prompt suggestions (Settings → Permissions & chat). */
export function promptSuggestionsEnabled(): boolean {
  try {
    return loadSettings().promptSuggestionsEnabled !== false;
  } catch {
    return false;
  }
}
