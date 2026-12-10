import { handleSteerRequest } from '@/lib/steering-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleSteerRequest(req);
}
