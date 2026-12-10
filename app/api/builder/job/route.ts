import { execFile } from 'child_process';
import { exactObject, jsonBody, withBuilder } from '@/lib/builder/guard';
import { currentJob, jobLogPath } from '@/lib/builder/release';
import { cancelWindowsBuild, startWindowsBuild } from '@/lib/builder/windows-cloud';
import { cancelMacosBuild, startMacosBuild } from '@/lib/builder/macos-cloud';
import { activeBuilderTarget } from '@/lib/builder/workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return withBuilder(async () => ({ job: currentJob() }));
}

export async function POST(req: Request) {
  return withBuilder(async () => {
    const body = exactObject<{ action?: string }>(await jsonBody(req), ['action']);
    if (body.action === 'retry-windows') {
      // Re-dispatches the GitHub Actions Windows build of the published release;
      // it can only add the Windows assets to a release that already exists.
      const windows = startWindowsBuild(activeBuilderTarget());
      if (!windows) throw new Error('There is no published release to build Windows for');
      return { windows };
    }
    if (body.action === 'cancel-windows') {
      return { windows: await cancelWindowsBuild(activeBuilderTarget()) };
    }
    if (body.action === 'retry-macos') {
      // A Windows PC's release: re-dispatches the GitHub Actions macOS build;
      // it can only add the macOS apps to a release that already exists.
      const macos = startMacosBuild(activeBuilderTarget());
      if (!macos) throw new Error('There is no published release to build macOS for');
      return { macos };
    }
    if (body.action === 'cancel-macos') {
      return { macos: await cancelMacosBuild(activeBuilderTarget()) };
    }
    if (body.action !== 'reveal-log') throw new Error('Unknown job action');
    const job = currentJob();
    if (!job) throw new Error('There is no build to show');
    const target = jobLogPath(job.id);
    if (process.platform !== 'darwin') return { revealed: false, path: target };
    execFile('/usr/bin/open', ['-R', target], () => {});
    return { revealed: true, path: target };
  });
}
