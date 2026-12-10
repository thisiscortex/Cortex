import { NextResponse } from 'next/server';
import { CALLBOT_PRODUCT_ID } from '@/lib/appstore';
import {
  readCallbotEnv,
  restartCallbot,
  openCallbot,
  listCallbotDevices,
  upsertCallbotEnvValues,
} from '@/lib/callbot-config';
import { CALLBOT_CURATED_KEYS, CALLBOT_SECRET_KEYS, findCallbotField } from '@/lib/callbot-config-fields';
import { appendInstallLog } from '@/lib/install-log';
import { loadSettings } from '@/lib/settings';
import { findCodexBin } from '@/lib/paths';
import { requireActiveAppStoreSubscription } from '@/lib/appstore-subscription';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SECRET_MASK_PREFIX = '••••••';

type RedactedValue = string | { set: boolean; suffix: string };

function redactValues(values: Record<string, string>): Record<string, RedactedValue> {
  const out: Record<string, RedactedValue> = {};
  for (const [key, value] of Object.entries(values)) {
    if (CALLBOT_SECRET_KEYS.has(key)) {
      out[key] = value ? { set: true, suffix: value.slice(-4) } : { set: false, suffix: '' };
    } else {
      out[key] = value;
    }
  }
  return out;
}

// Values Cortex can auto-detect on this machine, offered as suggestions for the
// matching fields (e.g. the Codex CLI path, which CallBot otherwise falls back
// to a hardcoded default for).
function detectedValues(): Record<string, string> {
  const detected: Record<string, string> = {};
  const codex = findCodexBin();
  if (codex) detected.CODEX_COMMAND = codex;
  return detected;
}

function buildGetPayload() {
  const { exists, values } = readCallbotEnv();
  const installed = loadSettings().installedProducts[CALLBOT_PRODUCT_ID] === true;
  return {
    exists,
    installed,
    values: redactValues(values),
    detected: detectedValues(),
    devices: listCallbotDevices(),
  };
}

export async function GET(req: Request) {
  // `?reveal=<SECRET_KEY>` returns that one secret's full value, on explicit
  // user request only (the eye toggle). Every other read stays redacted. The
  // value is only ever in the response body, never logged or put in a URL.
  const reveal = new URL(req.url).searchParams.get('reveal');
  if (reveal) {
    if (!CALLBOT_SECRET_KEYS.has(reveal)) {
      return NextResponse.json({ error: 'Not a revealable field' }, { status: 400 });
    }
    const { values } = readCallbotEnv();
    return NextResponse.json({ key: reveal, value: values[reveal] || '' });
  }
  return NextResponse.json(buildGetPayload());
}

export async function PUT(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body?.values || typeof body.values !== 'object') {
    return NextResponse.json({ error: 'Provide a `values` object' }, { status: 400 });
  }

  const submitted = body.values as Record<string, unknown>;
  const { values: onDisk } = readCallbotEnv();
  const toWrite: Record<string, string> = {};

  for (const [key, rawValue] of Object.entries(submitted)) {
    if (!CALLBOT_CURATED_KEYS.has(key)) {
      return NextResponse.json({ error: `${key} is not a configurable field` }, { status: 400 });
    }
    const field = findCallbotField(key)!;

    if (field.type === 'secret') {
      if (typeof rawValue !== 'string' || !rawValue || rawValue.startsWith(SECRET_MASK_PREFIX)) {
        continue; // empty or still-masked → leave the on-disk secret untouched
      }
      toWrite[key] = rawValue;
      continue;
    }

    if (field.type === 'boolean') {
      if (typeof rawValue !== 'boolean') {
        return NextResponse.json({ error: `${key} must be a boolean` }, { status: 400 });
      }
      toWrite[key] = rawValue ? 'true' : 'false';
      continue;
    }

    if (field.type === 'number') {
      if (typeof rawValue !== 'number' || !Number.isFinite(rawValue) || !Number.isInteger(rawValue)) {
        return NextResponse.json({ error: `${key} must be an integer` }, { status: 400 });
      }
      toWrite[key] = String(rawValue);
      continue;
    }

    if (field.type === 'select') {
      if (typeof rawValue !== 'string' || !field.options?.includes(rawValue)) {
        return NextResponse.json(
          { error: `${key} must be one of ${field.options?.join(', ')}` },
          { status: 400 },
        );
      }
      toWrite[key] = rawValue;
      continue;
    }

    // text / textarea
    if (typeof rawValue !== 'string') {
      return NextResponse.json({ error: `${key} must be a string` }, { status: 400 });
    }
    toWrite[key] = rawValue;
  }

  const changedKeys = Object.keys(toWrite).filter((key) => onDisk[key] !== toWrite[key]);
  if (changedKeys.length > 0) {
    upsertCallbotEnvValues(toWrite);
    appendInstallLog(CALLBOT_PRODUCT_ID, 'config', `saved: ${changedKeys.join(', ')}`);
  }

  return NextResponse.json({ ok: true, ...buildGetPayload() });
}

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (body?.action !== 'restart' && body?.action !== 'open') {
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }

  if (body.action === 'open') {
    try {
      await requireActiveAppStoreSubscription();
    } catch (error) {
      const coded = error as Error & { code?: string };
      return NextResponse.json(
        { error: coded.message, code: coded.code || 'subscription_required' },
        { status: coded.code === 'subscription_unavailable' ? 503 : 402 },
      );
    }
  }

  const result = body.action === 'open' ? await openCallbot() : await restartCallbot();
  if (!result.ok) {
    return NextResponse.json({ error: result.error || 'CallBot action failed' }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
