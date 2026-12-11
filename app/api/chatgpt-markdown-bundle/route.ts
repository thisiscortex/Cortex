import { loadTagBundleOnce } from '@/lib/chatgpt-markup/tag-bundle-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(await loadTagBundleOnce(), { headers: { 'Cache-Control': 'no-store' } });
}
