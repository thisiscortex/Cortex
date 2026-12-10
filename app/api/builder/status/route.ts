import { builderStatus } from '@/lib/builder/status';
import { withBuilder } from '@/lib/builder/guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return withBuilder(async () => builderStatus());
}
