import type http from 'node:http';
import { HOST_TOKEN_HEADER, tokenMatches, type HostGrant } from '../host-bridge/auth';
import { HostCallError, type HostHandlers } from '../host-bridge/capabilities';
import { APP_AG_UI_MAX_BYTES, AppAgUiError, appAgUiEvents, parseAppAgUiInput, type AppAgUiRunner } from './contract';
import { appAgUiRuntime } from './runtime';

type AgUiGrant = Pick<HostGrant, 'appId' | 'permissions'>;

/**
 * The single inference gate shared by App Store processes and installed HTML
 * miniapps. Transports authenticate their caller first, then delegate every
 * permission, parsing, concurrency, timeout, cancellation and event decision
 * here so a new surface cannot accidentally invent a looser LLM boundary.
 */
export function createAppAgUiGateway(grant: AgUiGrant, injected?: AppAgUiRunner) {
  const active = new Set<AbortController>();
  // Host sockets outlive Next route recompilations. Resolve the runtime with
  // this module: a later import from a retained callback can use a disposed
  // Webpack module table after HMR and fail before any provider is invoked.
  // selection() still rereads Cortex settings on each request.
  const runner = injected ?? appAgUiRuntime;

  function assertPermission(): void {
    if (!grant.permissions.includes('llm:invoke')) {
      throw new AppAgUiError('This app did not declare llm:invoke.', 'permission_denied', 403);
    }
  }

  function parse(raw: unknown) {
    assertPermission();
    let value = raw;
    if (typeof raw === 'string') {
      if (Buffer.byteLength(raw) > APP_AG_UI_MAX_BYTES) {
        throw new AppAgUiError('Body too large.', 'app_ag_ui_body_too_large', 413);
      }
      try { value = JSON.parse(raw); }
      catch { throw new AppAgUiError('Invalid AG-UI JSON.', 'invalid_json', 400); }
    }
    return parseAppAgUiInput(value);
  }

  async function execute(raw: unknown, signal?: AbortSignal) {
    const input = parse(raw);
    if (active.size >= 8) throw new AppAgUiError('This app has too many in-flight inference calls.', 'app_ag_ui_busy', 429);
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(), 180000);
    active.add(controller);
    try { return { input, result: await runner.run(input, controller.signal) }; }
    catch (error) {
      if (controller.signal.aborted) throw new AppAgUiError('Run cancelled.', 'app_ag_ui_cancelled', 499);
      throw error;
    }
    finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); active.delete(controller); }
  }

  async function complete(raw: unknown, signal?: AbortSignal) {
    const { input, result } = await execute(raw, signal);
    return {
      ...result,
      events: [{ type: 'RUN_STARTED', threadId: input.threadId, runId: input.runId }, ...appAgUiEvents(input, result)],
    };
  }

  return {
    appId: grant.appId,
    assertPermission,
    parse,
    selection() { assertPermission(); return runner.selection(); },
    execute,
    complete,
    close() { for (const controller of active) controller.abort(); },
  };
}

export function createAppAgUiTransport(grant: HostGrant, injected?: AppAgUiRunner) {
  const gateway = createAppAgUiGateway(grant, injected);
  const handlers: HostHandlers = {
    'llm.complete': async params => {
      try {
        return await gateway.complete(params);
      } catch (e) {
        if(e instanceof AppAgUiError)throw new HostCallError(e.message,e.code,e.status);
        throw e;
      }
    },
  };
  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const error = (status: number, code: string, message: string) => {
      res.writeHead(status, { 'content-type':'application/json', 'cache-control':'no-store' });
      res.end(JSON.stringify({error:message,code}));
    };
    const token = req.headers[HOST_TOKEN_HEADER];
    if (typeof token !== 'string' || !tokenMatches(grant.token,token)) return error(401,'unauthorized','A valid app host token is required.');
    try { gateway.assertPermission(); }
    catch (e) { return error(e instanceof AppAgUiError?e.status:403,e instanceof AppAgUiError?e.code:'permission_denied',e instanceof AppAgUiError?e.message:'This app cannot invoke the LLM.'); }
    if (req.url === '/v1/ag-ui/provider' && req.method === 'GET') {
      try { res.setHeader('content-type','application/json'); res.setHeader('cache-control','no-store'); res.end(JSON.stringify(gateway.selection())); }
      catch(e) { error(e instanceof AppAgUiError?e.status:503,e instanceof AppAgUiError?e.code:'host_error',e instanceof AppAgUiError?e.message:'Provider is unavailable.'); }
      return;
    }
    if (req.url !== '/v1/ag-ui' || req.method !== 'POST') return error(405,'method_not_allowed','Use POST /v1/ag-ui.');
    if (!String(req.headers['content-type']||'').startsWith('application/json')) return error(415,'content_type','Use application/json.');
    let input;
    try {
      const chunks:Buffer[]=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>APP_AG_UI_MAX_BYTES)throw new AppAgUiError('Body too large.','app_ag_ui_body_too_large',413);chunks.push(chunk);}
      input=gateway.parse(Buffer.concat(chunks).toString('utf8'));
    } catch(e) { return error(e instanceof AppAgUiError?e.status:400,e instanceof AppAgUiError?e.code:'invalid_json',e instanceof AppAgUiError?e.message:'Invalid AG-UI JSON.'); }
    // Provider setup failures are host failures, not malformed request JSON.
    // Check before beginning SSE or spending quota and keep internals private.
    try { gateway.selection(); }
    catch(e) { return error(e instanceof AppAgUiError?e.status:503,e instanceof AppAgUiError?e.code:'host_error',e instanceof AppAgUiError?e.message:'Provider is unavailable.'); }
    const controller=new AbortController();
    res.on('close',()=>controller.abort());
    res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache, no-transform','x-content-type-options':'nosniff'});
    const send=(event:Record<string,unknown>)=>{if(!res.destroyed)res.write('data: '+JSON.stringify(event)+'\n\n');};
    send({type:'RUN_STARTED',threadId:input.threadId,runId:input.runId});
    try {const completed=await gateway.execute(input,controller.signal); for(const event of appAgUiEvents(input,completed.result))send(event);}
    catch(e) {send({type:'RUN_ERROR',code:controller.signal.aborted?'app_ag_ui_cancelled':e instanceof AppAgUiError?e.code:'app_ag_ui_provider_error',message:controller.signal.aborted?'Run cancelled.':e instanceof AppAgUiError?e.message:'The Cortex provider could not complete the run.'});}
    finally{res.end();}
  }
  return { handlers, handle, close(){gateway.close();} };
}
