/**
 * Where "Open in ChatGPT" goes: the desktop app when this Mac has it (that is
 * also where a dot's reminders run), else chatgpt.com in the user's browser,
 * where they are signed in.
 */

const CHATGPT_DOTS_URL = 'https://chatgpt.com/dots';

export async function openChatGptApp(): Promise<boolean> {
  try {
    const response = await fetch('/api/dots/chatgpt-app', { method: 'POST', cache: 'no-store' });
    return response.ok;
  } catch {
    return false;
  }
}

export function openChatGptWeb(): void {
  const shell = (window as unknown as { claudeSessions?: { openExternal?: (url: string) => Promise<unknown> } }).claudeSessions;
  if (typeof shell?.openExternal === 'function') {
    void shell.openExternal(CHATGPT_DOTS_URL).catch(() => window.open(CHATGPT_DOTS_URL, '_blank', 'noopener,noreferrer'));
  } else {
    window.open(CHATGPT_DOTS_URL, '_blank', 'noopener,noreferrer');
  }
}

export async function openChatGpt(preferApp: boolean): Promise<void> {
  if (preferApp && await openChatGptApp()) return;
  openChatGptWeb();
}
