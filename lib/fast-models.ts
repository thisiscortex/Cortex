import { getAgentModelCatalog } from './agent-models';

/**
 * Model selection for the app's internal, non-user-facing CLI calls — goal
 * evaluation and knowledge-graph extraction.
 *
 * These run automatically and often (extraction fires after every completed
 * turn), so they deliberately pick the cheapest, fastest model each provider
 * offers rather than whatever the user has selected for their own chats. The
 * catalogs are resolved at run time because both CLIs ship new models on their
 * own schedule; the hard-coded fallbacks only apply when the catalog can't be
 * read at all.
 */

/**
 * Claude's cheapest tier. Falls back to the active model only when Haiku is
 * genuinely unavailable — an expensive fallback, but a working one, and the
 * caller's alternative is no extraction at all.
 */
export async function pickFastClaudeModel(): Promise<string> {
  try {
    const catalog = await getAgentModelCatalog('claude');
    const haiku = catalog.models.find((m) => m.value === 'haiku' && !m.disabled);
    return haiku?.value || catalog.activeModel;
  } catch {
    return 'haiku';
  }
}

/**
 * Codex's cheapest tier. Returns '' when no catalog is available, which callers
 * pass through as "no -c model= override" — letting the CLI use its own default
 * rather than guessing a model id that may not exist.
 */
export async function pickFastCodexModel(): Promise<string> {
  try {
    const catalog = await getAgentModelCatalog('codex');
    const cheap = catalog.models.find((m) => /mini|nano/i.test(m.value));
    return cheap?.value || catalog.activeModel;
  } catch {
    return '';
  }
}
