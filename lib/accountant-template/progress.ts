export type TemplateProgress = {
  stage:
    | 'starting'
    | 'reading'
    | 'writing'
    | 'repairing'
    | 'testing'
    | 'replaying'
    | 'researching'
    | 'cached'
    | 'preview'
    | 'upload'
    | 'activate'
    | 'directory'
    | 'vendor'
    | 'save'
    | 'sync';
  attempt?: number;
  rows?: number;
  columns?: number;
  completed?: number;
  total?: number;
  country?: string;
};
export type ReportProgress = (event: TemplateProgress) => void;
export const progressMime = 'application/x-ndjson';

// Only the interactive client opts into streaming. Programmatic clients
// continue to receive the original JSON response and HTTP status.
export function withTemplateProgress(req: Request, run: (report: ReportProgress) => Promise<Response>) {
  if (req.headers.get('accept') !== progressMime) return run(() => {});
  const encoder = new TextEncoder();
  let closed = false;
  return new Response(
    new ReadableStream({
      async start(controller) {
        function send(event: unknown) {
          if (!closed) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        }
        try {
          const response = await run((progress) => send({ progress }));
          send({ status: response.status, result: await response.json() });
        } catch {
          send({ status: 500, result: { error: 'Template request failed.' } });
        } finally {
          if (!closed) controller.close();
        }
      },
      cancel() {
        closed = true;
      },
    }),
    {
      headers: {
        'Content-Type': progressMime,
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
      },
    },
  );
}

export async function readTemplateResult(response: Response, report: ReportProgress) {
  if (!response.body || !response.headers.get('content-type')?.includes(progressMime)) return response.json();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw Error('Progress connection interrupted. Check the current status before retrying.');
      pending += value;
      let pos;
      while ((pos = pending.indexOf('\n')) !== -1) {
        const event = JSON.parse(pending.slice(0, pos));
        pending = pending.slice(pos + 1);
        if (event.progress) report(event.progress);
        else if (event.status >= 400) throw Error(event.result?.error || 'Template request failed.');
        else if (event.result) return event.result;
      }
    }
  } finally {
    reader.releaseLock();
  }
}
