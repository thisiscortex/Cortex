/**
 * ChatGPT Web models are Codex models whose slug starts with `chatgpt-web/`. They run through the
 * GPT x Codex App Store app instead of OpenAI's API. Pure and dependency-free so renderer code can
 * use the same predicate as the engine.
 */
export const CHATGPT_WEB_MODEL_PREFIX = 'chatgpt-web/';
export const CHATGPT_WEB_APP_ID = 'gpt-x-codex';

export function isChatGptWebModel(model: unknown): model is `chatgpt-web/${string}` {
  return typeof model === 'string'
    && model.startsWith(CHATGPT_WEB_MODEL_PREFIX)
    && model.length > CHATGPT_WEB_MODEL_PREFIX.length;
}
