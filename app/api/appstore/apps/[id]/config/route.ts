import { atomicWriteJson, readJsonFile } from '@/lib/appstore/fs';
import { appPaths } from '@/lib/appstore/paths';
import { guard, json } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;
const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * The app's settings, minus anything the engine generated.
 *
 * Declared secrets live in the same file — that is what lets a repair preserve
 * them — but they must never leave over HTTP. They are reported as present or
 * absent and nothing more: a settings screen needs to know whether a token
 * exists, never what it is.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const checked = await guard(id);
  if (checked.failed) return checked.response;

  const stored = readJsonFile<Record<string, unknown>>(appPaths(id).settingsFile) ?? {};
  const secretNames = new Set(checked.app.manifest.install.secrets.map((secret) => secret.name));
  const settings = Object.fromEntries(
    Object.entries(stored).filter(([key]) => !secretNames.has(key)),
  );

  return json({
    id,
    settings,
    secrets: [...secretNames].map((name) => ({ name, present: typeof stored[name] === 'string' })),
    settingsSurface: checked.app.manifest.surfaces.settings,
  });
}

/** Write settings. Declared secrets are refused: the engine owns those. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const checked = await guard(id);
  if (checked.failed) return checked.response;

  const raw = await req.text();
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
    return json({ error: 'The request body is too large.', code: 'body_too_large' }, 413);
  }

  let patch: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw || '{}') as { settings?: unknown };
    if (!parsed.settings || typeof parsed.settings !== 'object' || Array.isArray(parsed.settings)) {
      return json({ error: 'Send { "settings": { … } }.', code: 'invalid_request' }, 400);
    }
    patch = parsed.settings as Record<string, unknown>;
  } catch {
    return json({ error: 'The request body is not valid JSON.', code: 'invalid_json' }, 400);
  }

  const secretNames = new Set(checked.app.manifest.install.secrets.map((secret) => secret.name));
  for (const key of Object.keys(patch)) {
    if (!SAFE_KEY.test(key)) {
      return json({ error: `The settings key "${key}" is invalid.`, code: 'invalid_settings_key' }, 400);
    }
    if (secretNames.has(key)) {
      return json(
        { error: `"${key}" is generated and preserved by Cortex, so it cannot be set here.`, code: 'settings_key_reserved' },
        409,
      );
    }
  }

  const file = appPaths(id).settingsFile;
  const stored = readJsonFile<Record<string, unknown>>(file) ?? {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete stored[key];
    else stored[key] = value;
  }
  atomicWriteJson(file, stored);

  return json({ ok: true, id, written: Object.keys(patch) });
}
