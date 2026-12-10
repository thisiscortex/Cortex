import { NextResponse } from 'next/server';
import { POSTIZ_PRODUCT_ID } from '@/lib/appstore';
import {
  readPostizLocalEnv,
  restartPostizStack,
  upsertPostizLocalEnvValues,
} from '@/lib/postiz-config';
import { POSTIZ_CURATED_KEYS, POSTIZ_SECRET_KEYS, findPostizField } from '@/lib/postiz-config-fields';
import { appendInstallLog } from '@/lib/install-log';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SECRET_MASK_PREFIX = '••••••';

type RedactedValue = string | { set: boolean; suffix: string };

function redactValues(values: Record<string, string>): Record<string, RedactedValue> {
  const out: Record<string, RedactedValue> = {};
  for (const key of POSTIZ_CURATED_KEYS) {
    const value = values[key] || '';
    if (POSTIZ_SECRET_KEYS.has(key)) {
      out[key] = value ? { set: true, suffix: value.slice(-4) } : { set: false, suffix: '' };
    } else {
      out[key] = value;
    }
  }
  return out;
}

function buildGetPayload() {
  const { exists, values } = readPostizLocalEnv();
  return { exists, values: redactValues(values) };
}

export async function GET(req: Request) {
  // `?reveal=<SECRET_KEY>` returns that one secret's full value on explicit user
  // request (the eye toggle). Everything else stays redacted.
  const reveal = new URL(req.url).searchParams.get('reveal');
  if (reveal) {
    if (!POSTIZ_SECRET_KEYS.has(reveal)) {
      return NextResponse.json({ error: 'Not a revealable field' }, { status: 400 });
    }
    const { values } = readPostizLocalEnv();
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
  const { values: onDisk } = readPostizLocalEnv();
  const toWrite: Record<string, string> = {};

  for (const [key, rawValue] of Object.entries(submitted)) {
    if (!POSTIZ_CURATED_KEYS.has(key)) {
      return NextResponse.json({ error: `${key} is not a configurable field` }, { status: 400 });
    }
    const field = findPostizField(key)!;
    if (field.type === 'secret') {
      // Empty or still-masked → leave the on-disk secret untouched.
      if (typeof rawValue !== 'string' || !rawValue || rawValue.startsWith(SECRET_MASK_PREFIX)) continue;
      toWrite[key] = rawValue;
      continue;
    }
    // text: an empty string is a valid "clear this value".
    if (typeof rawValue !== 'string') {
      return NextResponse.json({ error: `${key} must be a string` }, { status: 400 });
    }
    toWrite[key] = rawValue.trim();
  }

  const changedKeys = Object.keys(toWrite).filter((key) => (onDisk[key] || '') !== toWrite[key]);
  if (changedKeys.length > 0) {
    upsertPostizLocalEnvValues(toWrite);
    // Log key names only — never the values (they include secrets).
    appendInstallLog(POSTIZ_PRODUCT_ID, 'config', `saved provider env: ${changedKeys.join(', ')}`);
  }
  return NextResponse.json({ ok: true, changed: changedKeys.length, ...buildGetPayload() });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  if (body?.action !== 'restart') {
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }
  const result = await restartPostizStack();
  if (!result.ok) {
    return NextResponse.json({ error: result.error || 'Restart failed' }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
