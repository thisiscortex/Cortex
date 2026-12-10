import { NextResponse } from 'next/server';
import { validateCortexTool, CortexToolError } from '@/lib/cortex-tools/contract';
import { readBrainEditor, writeBrainEditor } from '@/lib/perspectives/editor';
import { duplicatePerspective, updatePerspective } from '@/lib/perspectives/store';
import { readBrainPreferences, writeBrainPreferences } from '@/lib/perspectives/preferences';
import { isTrustedPerspectiveMutation } from '@/lib/perspectives/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
type Context = { params: Promise<{ id: string }> };
function fail(message: string, status = 400): never { throw Object.assign(new Error(message), { status }); }
function active(request: Request) { if (request.signal.aborted) fail('Brain editor request was aborted.', 499); }
function result(value: unknown, status = 200) {
  if (Buffer.byteLength(JSON.stringify(value)) > 128 * 1024) fail('Brain editor readback is too large. Choose a smaller file page.', 413);
  return NextResponse.json(value, { status, headers });
}
function failure(error: unknown) {
  const status = error instanceof CortexToolError ? error.status : typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : 400;
  return NextResponse.json({ error: error instanceof Error && (!('code' in error) || error instanceof CortexToolError) ? error.message : 'The Brain editor request failed.' }, { status, headers });
}
async function body(request: Request, maximum: number) {
  active(request);
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) fail('Content-Type must be application/json.', 415);
  const reader = request.body?.getReader();
  if (!reader) fail('A JSON body is required.');
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximum) { await reader.cancel(); fail('Brain editor request is too large.', 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  active(request);
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail('Invalid Brain editor JSON.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.hasOwn(parsed, 'id')) fail('A Brain editor object without an id override is required.');
  return { value: parsed as Record<string, unknown>, bytes };
}
export async function GET(request: Request, context: Context) {
  try {
    active(request);
    const { id } = await context.params;
    const query = new URL(request.url).searchParams;
    const args: Record<string, unknown> = { id };
    for (const [key, value] of query) {
      if (!['revision', 'fileId', 'offset', 'limit'].includes(key) || query.getAll(key).length !== 1) fail('Unknown or repeated Brain editor query field.');
      if (key === 'fileId') args[key] = value;
      else {
        if (!/^(?:0|[1-9]\d*)$/.test(value)) fail(`Invalid ${key}.`);
        args[key] = Number(value);
      }
    }
    const validated = validateCortexTool({ tool: 'brain_editor_read', arguments: args }).args;
    const payload = await readBrainEditor(validated as { id: string; revision?: number; fileId?: string; offset?: number; limit?: number });
    active(request);
    return result(payload);
  } catch (error) { return failure(error); }
}
export async function PUT(request: Request, context: Context) {
  if (!isTrustedPerspectiveMutation(request)) return NextResponse.json({ error: 'Brain changes must come from Cortex.' }, { status: 403, headers });
  try {
    const { id } = await context.params;
    const parsed = await body(request, 1024 * 1024);
    const args = validateCortexTool({ tool: 'brain_editor_save', arguments: { id, ...parsed.value } }).args;
    const payload = await writeBrainEditor(args as { id: string; revision: number; fileId: string; content: string }, { isActive: () => !request.signal.aborted });
    active(request);
    return result(payload);
  } catch (error) { return failure(error); }
}
export async function POST(request: Request, context: Context) {
  if (!isTrustedPerspectiveMutation(request)) return NextResponse.json({ error: 'Brain changes must come from Cortex.' }, { status: 403, headers });
  try {
    const { id } = await context.params;
    const parsed = await body(request, 256 * 1024);
    const { action, ...patch } = parsed.value;
    if (action !== 'clone' && action !== 'metadata') fail('action must be clone or metadata.');
    if (action === 'clone' && parsed.bytes > 16 * 1024) fail('Brain clone request is too large.', 413);
    if (!Number.isSafeInteger(patch.revision) || Number(patch.revision) < 1) fail('The latest revision is required.');
    const args = validateCortexTool({ tool: action === 'clone' ? 'brain_duplicate' : 'brain_update', arguments: { id, ...patch } }).args;
    active(request);
    if (action === 'clone') {
      const perspective = duplicatePerspective(id, args.name as string | undefined, args.revision as number);
      const preferences = readBrainPreferences();
      writeBrainPreferences({ pinnedIds: [...new Set([...preferences.pinnedIds, perspective.id])].slice(-100) });
      return result({ perspective }, 201);
    }
    const { id: _id, revision: _revision, ...changes } = args;
    return result({ perspective: updatePerspective(id, args.revision as number, changes) });
  } catch (error) { return failure(error); }
}
