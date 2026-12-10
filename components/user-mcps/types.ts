// Client mirror of the /api/user-mcps payload (lib/user-mcps.ts), so the
// renderer does not import server-only modules.
export type UserMcpProvider = 'claude' | 'codex' | 'gemini' | 'antigravity';

export interface UserMcpRegistration {
  provider: UserMcpProvider;
  status: 'registered' | 'not_registered' | 'unknown';
}

export interface UserMcp {
  name: string;
  description: string;
  createdAt: string;
  path: string;
  command: string;
  args: string[];
  envKeys: string[];
  registrations: UserMcpRegistration[];
}
