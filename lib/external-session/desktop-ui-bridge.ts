export interface DesktopSessionUiBridge {
  act: (input: { slug: string; sessionId: string; action: string; controlId?: string }) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
}
export function getDesktopSessionUiBridge(): DesktopSessionUiBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { claudeSessions?: { claudeDesktopControl?: DesktopSessionUiBridge } })
    .claudeSessions?.claudeDesktopControl ?? null;
}
