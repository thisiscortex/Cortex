import { NextRequest, NextResponse } from 'next/server';
import { beginSweetWalletSignIn, completeSweetWalletSignIn } from './auth';
import type { SweetAuthProvider } from './auth-types';
import { returnToSweetDashboardAfterSignIn } from './electron-bridge';

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function page(ok: boolean, message: string): NextResponse {
  return new NextResponse(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sweet sign-in</title><style>body{margin:0;background:#101512;color:#f7f2e8;font:16px system-ui;display:grid;min-height:100vh;place-items:center}.card{max-width:32rem;margin:2rem;padding:2rem;border:1px solid #34463b;border-radius:16px;background:#151e18}h1{margin-top:0;color:${ok ? '#77e9aa' : '#ffb3ac'}}p{color:#aebbb3;line-height:1.6}</style></head><body><main class="card"><h1>${ok ? 'Signed in' : 'Sign-in not completed'}</h1><p>${escapeHtml(message)}</p><p>You can close this page and return to Web3Intelligence Earning Dashboard.</p></main></body></html>`, {
    status: ok ? 200 : 400,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    },
  });
}

export function startSweetSignInResponse(request: NextRequest, provider: SweetAuthProvider): NextResponse {
  try {
    const ticket = request.nextUrl.searchParams.get('ticket') || '';
    const response = NextResponse.redirect(beginSweetWalletSignIn(provider, ticket), 302);
    response.headers.set('cache-control', 'no-store');
    response.headers.set('referrer-policy', 'no-referrer');
    return response;
  } catch (error) {
    return page(false, error instanceof Error ? error.message : 'Could not start Sweet sign-in.');
  }
}

export async function completeSweetSignInResponse(request: NextRequest, provider: SweetAuthProvider): Promise<NextResponse> {
  try {
    await completeSweetWalletSignIn(provider, {
      relay: request.nextUrl.searchParams.get('relay'),
      state: request.nextUrl.searchParams.get('state'),
      error: request.nextUrl.searchParams.get('error'),
    });
    await returnToSweetDashboardAfterSignIn();
    return page(true, 'Your Sweet session is ready.');
  } catch (error) {
    return page(false, error instanceof Error ? error.message : 'Could not complete Sweet sign-in.');
  }
}
