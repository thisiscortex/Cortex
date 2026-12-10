import { createOpenbotAgUiPostHandler } from '@/lib/openbot-ag-ui/handler';
import { openbotAgUiRuntime } from '@/lib/openbot-ag-ui/runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 600;

const handlePost = createOpenbotAgUiPostHandler(openbotAgUiRuntime);

export async function POST(request: Request): Promise<Response> {
  return handlePost(request);
}
