/**
 * Server side of pointer_context: asks Electron main (through the authenticated
 * computer-control bridge) for the marked element and window, then adds what
 * only the Next server knows — whether that window is Cortex and whether it is
 * the Builder development app — so the agent can decide what to edit.
 */

export interface PointerContextImage {
  kind: 'crop' | 'window';
  mimeType: string;
  data: string;
  width: number;
  height: number;
  point: { x: number; y: number };
}

export interface ElectronPointerContext {
  ok: true;
  source: 'enter' | 'voice' | 'fresh';
  ageMs: number;
  cursorMovedSinceMark: boolean;
  windowMovedOrResized: boolean;
  occludedAtPoint: boolean;
  point: { x: number; y: number };
  warnings: string[];
  app: { pid: number; name: string; bundleId: string; executable: string; bundlePath: string; isOwnProcess: boolean };
  window: { windowId: number; title: string; ownerName: string; bounds: { x: number; y: number; width: number; height: number } };
  element: unknown;
  elementComplete: boolean;
  cropRect: unknown;
  images: PointerContextImage[];
}

export interface PointerContextFailure { ok: false; code: string; error: string }

export class PointerContextHostError extends Error {
  constructor(readonly code: string, message: string, readonly status = 200) {
    super(message);
  }
}

const BRIDGE_TIMEOUT_MS = 20_000;
const MAX_IMAGE_BASE64_CHARS = 12 * 1024 * 1024;

export function pointerContextBridgeUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const base = env.ELECTRON_COMPUTER_CONTROL_URL || '';
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/api\/computer-control$/.test(base)) return null;
  return base.replace(/\/api\/computer-control$/, '/api/pointer-context');
}

export async function requestElectronPointerContext(
  body: { turnStartedAt: number; fresh: boolean; includeWindowImage: boolean },
  { env = process.env, fetchImpl = fetch }: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {},
): Promise<ElectronPointerContext> {
  const url = pointerContextBridgeUrl(env);
  const token = env.ELECTRON_COMPUTER_CONTROL_TOKEN || '';
  if (!url || !token) throw new PointerContextHostError('desktop_required', 'Pointer context needs the Cortex desktop app.', 503);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BRIDGE_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: 'no-store',
    });
    const data = await response.json().catch(() => null) as ElectronPointerContext | PointerContextFailure | null;
    if (!data || typeof data !== 'object') throw new PointerContextHostError('desktop_unavailable', 'The Cortex desktop host gave no answer.', 502);
    if (data.ok === false) {
      throw new PointerContextHostError(String(data.code || 'desktop_error'), String(data.error || 'Pointer context failed.'), response.status >= 500 ? 502 : 200);
    }
    if (!response.ok) throw new PointerContextHostError('desktop_error', `The Cortex desktop host returned HTTP ${response.status}.`, 502);
    return data;
  } catch (error) {
    if (error instanceof PointerContextHostError) throw error;
    if ((error as Error)?.name === 'AbortError') throw new PointerContextHostError('timeout', 'Reading the pointer context timed out.', 504);
    throw new PointerContextHostError('desktop_unavailable', 'The Cortex desktop host is not reachable.', 502);
  } finally {
    clearTimeout(timer);
  }
}

export interface PointerContextIdentity {
  ownBundleIds: readonly string[];
  developRunOwnsPid: (pid: number) => boolean;
  builderTarget: { id: string; displayName: string; workspace: string } | null;
}

/** Adds Cortex identity and trims anything not meant for the model. */
export function presentPointerContext(context: ElectronPointerContext, identity: PointerContextIdentity) {
  const isBuilderDevRun = identity.builderTarget !== null && identity.developRunOwnsPid(context.app.pid);
  const isCortex = context.app.isOwnProcess || isBuilderDevRun || identity.ownBundleIds.includes(context.app.bundleId);
  const images = context.images.filter((image) => (
    (image.kind === 'crop' || image.kind === 'window')
    && image.mimeType === 'image/png'
    && typeof image.data === 'string'
    && image.data.length <= MAX_IMAGE_BASE64_CHARS
  ));
  return {
    ok: true as const,
    source: context.source,
    ageMs: context.ageMs,
    cursorMovedSinceMark: context.cursorMovedSinceMark,
    windowMovedOrResized: context.windowMovedOrResized,
    occludedAtPoint: context.occludedAtPoint,
    warnings: context.warnings,
    app: {
      name: context.app.name,
      bundleId: context.app.bundleId,
      executable: context.app.executable,
      isCortex,
      isBuilderDevRun,
      ...(isBuilderDevRun && identity.builderTarget
        ? { builderTarget: { id: identity.builderTarget.id, name: identity.builderTarget.displayName, workspace: identity.builderTarget.workspace } }
        : {}),
    },
    window: { title: context.window.title, bounds: context.window.bounds },
    element: context.element,
    elementComplete: context.elementComplete,
    images,
  };
}
