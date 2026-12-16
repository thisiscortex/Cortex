import { NextResponse } from 'next/server';
import { clearClaudeCookieCache } from '@/lib/claude';
import { getTrackedAccountEmails, registerTrackedAccountEmails } from '@/lib/subscriber-manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Fired once when the app opens. Reports locally available Claude, Codex and Grok
// account emails to the shop regardless of whether the resume subscriber is
// enabled. Normal startup is cache-only for Claude so it cannot open Keychain.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const forceCookieRefresh = body?.forceCookieRefresh === true;
  if (forceCookieRefresh) clearClaudeCookieCache();
  // Normal startup must never open the user's Keychain. Reuse a cached email,
  // or a still-valid decrypted-cookie cache; explicit refresh/login actions
  // retain the live discovery path.
  const results = await getTrackedAccountEmails({ cachedClaudeOnly: !forceCookieRefresh });
  registerTrackedAccountEmails(results).catch(() => {
    // Best-effort background registration; account display should not wait on it.
  });
  return NextResponse.json({ ok: true, results });
}
