import { NextResponse } from 'next/server';
import {
  importConversationProject,
} from '@/lib/conversation-project';
import {
  conversationProjectImportErrorPayload,
  conversationProjectImportErrorStatus,
  parseConversationProjectImportRequest,
  streamConversationProjectImport,
  wantsConversationProjectNdjson,
} from '@/lib/conversation-project-import-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const parsed = parseConversationProjectImportRequest(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }

  if (wantsConversationProjectNdjson(req)) {
    return streamConversationProjectImport(parsed.value, importConversationProject);
  }

  try {
    const result = await importConversationProject(parsed.value);
    return NextResponse.json({
      projectPath: result.projectPath,
      archivePath: result.archivePath,
      bootstrapPrompt: result.bootstrapPrompt,
      archive: {
        format: result.archive.format,
        version: result.archive.version,
        id: result.archive.id,
        title: result.archive.title,
        source: result.archive.source,
        completeness: result.archive.completeness,
      },
      report: result.report,
    });
  } catch (error) {
    return NextResponse.json(
      conversationProjectImportErrorPayload(error),
      { status: conversationProjectImportErrorStatus(error) },
    );
  }
}
