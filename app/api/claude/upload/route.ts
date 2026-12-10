import fs from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import {
  getCookies,
  claudeUpload,
  claudeLoginRequiredPayload,
  isClaudeLoginRequiredError,
  type ClaudeUploadResult,
} from '@/lib/claude';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 25 * 1024 * 1024; // 25 MB

// Upload composer attachments to Claude.ai's file API and return their UUIDs so
// the conversation completion can attach them. Bytes are staged to a temp file
// because the Python uploader reads from a path, then removed once Claude.ai has
// taken the file.
export async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Expected multipart form data' }, { status: 400 });
  }

  const entries = form.getAll('files').filter((f): f is File => f instanceof File);
  if (!entries.length) {
    return NextResponse.json({ error: 'No files provided' }, { status: 400 });
  }

  let orgId: string;
  try {
    const cookies = await getCookies();
    if (!cookies.lastActiveOrg) {
      return NextResponse.json(claudeLoginRequiredPayload(), { status: 401 });
    }
    orgId = cookies.lastActiveOrg;
  } catch (e: any) {
    if (isClaudeLoginRequiredError(e)) {
      return NextResponse.json(claudeLoginRequiredPayload(), { status: 401 });
    }
    return NextResponse.json({ error: e.message || 'Could not read Claude cookies' }, { status: 500 });
  }

  const staged: string[] = [];
  try {
    const results: ClaudeUploadResult[] = [];
    for (const file of entries) {
      if (file.size > MAX_BYTES) {
        return NextResponse.json(
          { error: `${file.name} exceeds the ${MAX_BYTES / (1024 * 1024)} MB limit` },
          { status: 413 },
        );
      }
      const tmp = path.join(os.tmpdir(), `claude-upload-${randomUUID()}`);
      fs.writeFileSync(tmp, Buffer.from(await file.arrayBuffer()));
      staged.push(tmp);
      results.push(
        await claudeUpload({
          orgId,
          filePath: tmp,
          fileName: file.name,
          contentType: file.type || 'application/octet-stream',
        }),
      );
    }
    return NextResponse.json({ files: results });
  } catch (e: any) {
    if (isClaudeLoginRequiredError(e)) {
      return NextResponse.json(claudeLoginRequiredPayload(), { status: 401 });
    }
    return NextResponse.json({ error: e.message || 'Upload failed' }, { status: 500 });
  } finally {
    for (const p of staged) {
      try { fs.rmSync(p, { force: true }); } catch { /* best-effort cleanup */ }
    }
  }
}
