/** Machine-readable failures for ChatGPT Web turns; `status` follows the session routes' HTTP use. */
export const CHATGPT_WEB_ERRORS = {
  CHATGPT_WEB_APP_NOT_INSTALLED: { status: 409, message: 'Install GPT x Codex from the App Store to use ChatGPT Web models.' },
  CHATGPT_WEB_APP_BROKEN: { status: 500, message: 'GPT x Codex is installed incorrectly. Repair it from the App Store.' },
  CHATGPT_WEB_LOGIN_REQUIRED: { status: 401, message: 'Open GPT x Codex from the App Store and sign in to ChatGPT.' },
  CHATGPT_WEB_SMOKE_REQUIRED: { status: 409, message: 'Open GPT x Codex from the App Store to finish its one-time setup.' },
  CHATGPT_WEB_STARTING_TIMEOUT: { status: 504, message: 'GPT x Codex did not become ready in time. Try again in a moment.' },
  CHATGPT_WEB_RUNTIME_FAILED: { status: 502, message: 'GPT x Codex stopped with an error. Open its settings from the App Store.' },
  CHATGPT_WEB_MODEL_UNAVAILABLE: { status: 409, message: 'This ChatGPT Web model is not available for the signed-in ChatGPT account. Choose another model.' },
  CHATGPT_WEB_TAB_LIMIT: { status: 429, message: 'ChatGPT Web is already running five turns. Wait for one to finish or stop another session.' },
  CHATGPT_WEB_SURFACE_FORBIDDEN: { status: 403, message: 'ChatGPT Web models are only available in Cortex chats.' },
  CHATGPT_WEB_ROUTE_MISSING: { status: 500, message: 'A ChatGPT Web model reached Codex without the GPT x Codex route.' },
} as const;

export type ChatGptWebErrorCode = keyof typeof CHATGPT_WEB_ERRORS;

export function chatGptWebError(code: ChatGptWebErrorCode, detail?: string): Error & { status: number; code: ChatGptWebErrorCode } {
  const known = CHATGPT_WEB_ERRORS[code];
  const message = detail ? `${known.message} (${detail})` : known.message;
  return Object.assign(new Error(message), { status: known.status, code });
}

/** The daemon reports the five-tab cap in plain text; give it a stable code for the UI. */
export function classifyChatGptWebFailure(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  if (/already has 5 browser tabs/i.test(message)) return chatGptWebError('CHATGPT_WEB_TAB_LIMIT');
  return error;
}
