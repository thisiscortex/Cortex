import { NextRequest } from 'next/server';
import { completeSweetSignInResponse } from '@/lib/sweet-wallet-dashboard/auth-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  return completeSweetSignInResponse(request, 'google');
}
