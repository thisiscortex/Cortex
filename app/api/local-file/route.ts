import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { NextResponse } from 'next/server';
import { APPS_ROOT } from '@/lib/appstore/paths';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Serve local images/videos so the transcript can render them inline (a web page
// can't load file:// paths). Two layers keep this from reading arbitrary files:
//   1. the extension must be a known media type (below), so configs/keys/etc.
//      can't be served even by exact path;
//   2. the file must live in an ".uploads" dir (composer attachments) OR within
//      the user's home dir / temp dir (where the agent saves screenshots/renders) —
//      never system locations like /etc.
const MEDIA_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.heic': 'image/heic',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
};

// Roots a file may live under (besides an ".uploads" dir). Resolved once.
// App Store apps write their renders under the apps root, which can be moved
// out of home with CORTEX_APPS_ROOT; an app's MP4 must still play in the chat.
const canonical = (r: string) => { try { return fs.realpathSync(r); } catch { return path.resolve(r); } };
const ALLOWED_ROOTS = [os.homedir(), os.tmpdir(), APPS_ROOT,
  ...(process.platform === 'darwin' ? ['/tmp', '/private/tmp'] : []),
].map(canonical);

function within(child: string, root: string): boolean {
  return child === root || child.startsWith(root + path.sep);
}

function isServable(resolved: string): boolean {
  if (path.basename(path.dirname(resolved)) === '.uploads') return true;
  return ALLOWED_ROOTS.some((root) => within(resolved, root));
}

export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get('path') || '';
  if (!raw) {
    return NextResponse.json({ error: 'Missing path' }, { status: 400 });
  }

  const requested = path.resolve(raw);
  const resolved = canonical(requested);
  const ext = path.extname(resolved).toLowerCase();
  const mime = MEDIA_MIME[ext];

  // Must be a known media type, and either a composer attachment (".uploads")
  // or a file within the user's home / temp dir. path.resolve above collapses
  // any "../" so the containment check can't be defeated by traversal.
  if (!mime || !MEDIA_MIME[path.extname(requested).toLowerCase()] || !isServable(resolved)) {
    return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
  }
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const size = fs.statSync(resolved).size;

  // Videos need Range/206 support for seeking to work in <video> — harmless
  // for images, which never send a Range header.
  const range = req.headers.get('range');
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    const suffix = m && !m[1] && m[2] ? Number(m[2]) : null;
    const start = suffix !== null ? Math.max(0, size - suffix) : m?.[1] ? Number(m[1]) : 0;
    const end = suffix !== null ? size - 1 : m?.[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (!m || (!m[1] && !m[2]) || suffix === 0 || size === 0
      || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) {
      return new NextResponse(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    }
    const stream = Readable.toWeb(fs.createReadStream(resolved, { start, end })) as ReadableStream;
    return new NextResponse(stream, {
      status: 206,
      headers: {
        'Content-Type': mime,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=86400',
      },
    });
  }

  const stream = Readable.toWeb(fs.createReadStream(resolved)) as ReadableStream;
  return new NextResponse(stream, {
    status: 200,
    headers: {
      'Content-Type': mime,
      'Content-Length': String(size),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=86400',
    },
  });
}
