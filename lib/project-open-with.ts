export interface ProjectOpenApp { id: string; label: string; }
export interface ProjectOpenWithBridge {
  list: () => Promise<ProjectOpenApp[]>;
  open: (input: { cwd: string; app: string }) => Promise<{ ok: true }>;
}

export function getProjectOpenWithBridge(): ProjectOpenWithBridge | null {
  return typeof window === 'undefined' ? null
    : (window as unknown as { claudeSessions?: { projectOpenWith?: ProjectOpenWithBridge } }).claudeSessions?.projectOpenWith ?? null;
}
