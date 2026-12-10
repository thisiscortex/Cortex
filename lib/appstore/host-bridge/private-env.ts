/** An installed app must use its permission-scoped host grant, never the
 * desktop listener's authority to choose the app identity in a prompt. */
export function withoutAppApprovalEnvironment<T extends Record<string, string | undefined>>(env: T): T {
  const result = { ...env };
  for (const key of Object.keys(result)) if (key.toUpperCase().startsWith('ELECTRON_APP_APPROVAL_')) delete result[key];
  return result;
}
