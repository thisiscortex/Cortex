/** Tools a Claude side chat fork may use; the guard script enforces the same list. */
export const CLAUDE_SIDE_CHAT_TOOLS = ['Read', 'Grep', 'Glob'] as const;

/** The guard reads its root from this variable, never from hook input. */
export const SIDE_CHAT_ROOT_ENV = 'CORTEX_SIDE_CHAT_ROOT';

export function isSideChatTool(name: string): boolean {
  return (CLAUDE_SIDE_CHAT_TOOLS as readonly string[]).includes(name);
}

/**
 * `--settings` JSON that routes every Claude tool call through the HTTP hook
 * `/api/session-side-chat/guard`: tool and input-key whitelist plus realpath
 * containment in the session folder (see scripts/side-chat-guard/policy.mjs).
 * The root rides in the hook URL Cortex writes, never in model-controlled hook
 * input. An HTTP hook avoids spawning the packaged Electron binary per tool
 * call, which flashed a second Dock tile on macOS.
 */
export function claudeSideChatGuardSettings(root: string): string {
  const url = new URL('/api/session-side-chat/guard', `http://127.0.0.1:${process.env.PORT || '3000'}`);
  url.searchParams.set('root', root);
  return JSON.stringify({
    hooks: {
      PreToolUse: [{ matcher: '*', hooks: [{ type: 'http', url: url.toString() }] }],
    },
  });
}
