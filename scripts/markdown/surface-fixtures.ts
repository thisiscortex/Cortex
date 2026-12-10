import type { ChatMessage } from '../../lib/types';
import { popupControlFixture } from '../session-transcripts/popup-control-fixture';

export const table = '| Item | Count |\n|:---|---:|\n| Alpha | 42 |';
export const rich = (label: string) => `## ${label}\n\n**Formatted** content with *emphasis*.\n\n- First\n- Second\n\n${table}\n\n\`\`\`ts\nconst answer = 42;\n\`\`\`\n\n[Source](src/example.ts:12)`;
export const prompt: ChatMessage = { role: 'user', text: 'Inspect **formatting**', timestamp: '2026-09-26T00:00:00Z' };
export const history: ChatMessage[] = [prompt,
  { role: 'assistant', text: rich('COMMENTARY'), phase: 'commentary' },
  { role: 'assistant', text: '', thinking: rich('REASONING') },
  { role: 'assistant', text: rich('FINAL'), phase: 'final_answer' },
];

export function installSurfaceFixtures() {
  const originalFetch = window.fetch;
  const unexpected: string[] = [];
  let childStage: 'thinking' | 'text' | 'done' = 'thinking';
  let saved = history;
  let version = 1;
  let peerActive = false;
  let peer: ReadableStreamDefaultController<Uint8Array> | null = null;
  let seq = 0;
  let childPageRequests = 0;
  let childRegistryRequests = 0;
  let filePreviewRequests = 0;
  const childPagesByAgent = new Map<string, number>();
  const childRegistriesBySession = new Map<string, number>();
  let childPageGate: Promise<void> | null = null;
  let releaseChildPageGate: (() => void) | null = null;
  const encoder = new TextEncoder();
  const event = (value: object) => peer?.enqueue(encoder.encode(JSON.stringify({seq:++seq,event:value})+'\n'));
  window.fetch = async (input, init) => {
    const url = new URL(String(input), location.href);
    if (url.pathname === '/api/file-preview/handlers' && !url.search && (init?.method || 'GET') === 'GET') {
      filePreviewRequests += 1;
      return Response.json({ handlers: [] });
    }
    if (url.searchParams.get('metadata') === '1') {
      const base = popupControlFixture(url)!;
      return Response.json({ ...(await base.json()), cwd: '/tmp/markdown-project' });
    }
    const control = popupControlFixture(url);
    if (control) return control;
    if (url.pathname === '/api/status') return Response.json({
      settings: { installedProducts: {}, agentFastModeByProvider: {} },
      capforgeAvailable: false,
    });
    if (url.pathname === '/api/cli-updates') return Response.json({ busy: false, engines: [] });
    if (url.pathname === '/api/disk-space') return Response.json({freeBytes:64*1024**3,totalBytes:512*1024**3,level:'ok'});
    if (url.pathname.startsWith('/api/usage/quota/')) return Response.json({quota:null});
    if (url.pathname === '/api/local-llm/status') return Response.json({running:false,models:[],runtimes:[],config:{}});
    if (url.pathname.endsWith('/subagents')) {
      childRegistryRequests += 1;
      const sessionId = url.pathname.split('/').at(-2) || '';
      childRegistriesBySession.set(sessionId, (childRegistriesBySession.get(sessionId) || 0) + 1);
      return Response.json({subagents:sessionId==='child-fixture'&&url.searchParams.get('provider')==='codex'?[{
        id:'nested-fixture',provider:'codex',name:'/root/child/nested',label:'Nested',parentId:'child-fixture',status:'running',
      }]:[]});
    }
    if (url.pathname.includes('/subagents/') && url.pathname.endsWith('/page')) {
      childPageRequests += 1;
      const agentId = url.pathname.split('/').at(-2) || '';
      childPagesByAgent.set(agentId, (childPagesByAgent.get(agentId) || 0) + 1);
      if (childPageGate) await childPageGate;
      if(url.searchParams.get('q'))return Response.json({title:'Search fixture',messages:[{role:'assistant',text:'A historical literal **unfinished'}],activeTurn:true,page:{totalMessages:1,nextBefore:null}});
      const messages: ChatMessage[] = childStage === 'done' ? history : [prompt, childStage === 'thinking'
        ? {role:'assistant',text:'',thinking:rich('CHILD_REASONING')+'\n\n**unfinished'}
        : {role:'assistant',text:rich('CHILD_TEXT')+'\n\n[waiting](https://exam'}];
      return Response.json({title:'Child fixture',messages,activeTurn:childStage!=='done',revision:childStage,page:{totalMessages:messages.length,nextBefore:null}});
    }
    if (url.pathname === '/api/session/live-turn') {
      if (new Headers(init?.headers).get('Accept') === 'application/x-ndjson') {
        return new Response(new ReadableStream<Uint8Array>({start(controller) {
          peer=controller;
          event({type:'turn',turnId:'fixture-turn'});
          event({type:'user_message',text:'New popup task',timestamp:'2026-09-26T00:01:00Z'});
          event({type:'thinking',text:rich('POPUP_REASONING')+'\n\n**unfinished'});
        },cancel(){peer=null;}}),{headers:{'Content-Type':'application/x-ndjson'}});
      }
      return Response.json({active:peerActive,...(peerActive?{turnId:'fixture-turn'}:{})});
    }
    if (url.pathname.endsWith('/approval')) return Response.json({approval:null});
    if (url.pathname.endsWith('/page')) return Response.json({
      schemaVersion:1,generation:`fixture-${version}`,
      items:saved.map((message,position)=>({position,itemId:`message-${position}`,message,fragmentedFields:[]})),
      fragments:[],operations:[],pagination:{totalItems:saved.length,totalEntries:saved.length,nextCursor:null},
      conversation:{cwd:'/tmp/markdown-project',title:{status:'available',value:'Markdown popup'},lifecycle:{status:'inactive',persistedActiveTurn:false},representationRevision:`r-${version}`},
    });
    if (/^\/api\/session\/[^/]+\/[^/]+$/.test(url.pathname)) return Response.json({title:'Markdown popup',messages:saved,activeTurn:false});
    unexpected.push(`${init?.method||'GET'} ${url.pathname}`);
    return Response.json({error:'Unexpected fixture request'},{status:404});
  };
  return {
    unexpected,
    filePreviewRequests(){return filePreviewRequests;},
    child(stage: typeof childStage) {childStage=stage;},
    childRequests(){return {
      page:childPageRequests,registry:childRegistryRequests,
      pageByAgent:Object.fromEntries(childPagesByAgent),
      registryBySession:Object.fromEntries(childRegistriesBySession),
    };},
    resetChildRequests(){childPageRequests=0;childRegistryRequests=0;childPagesByAgent.clear();childRegistriesBySession.clear();},
    blockChildPage(){
      if (childPageGate) return;
      childPageGate=new Promise<void>(resolve=>{releaseChildPageGate=resolve;});
    },
    releaseChildPage(){
      releaseChildPageGate?.();
      releaseChildPageGate=null;
      childPageGate=null;
    },
    beginPeer(){peerActive=true;},
    peerText(){event({type:'thinking',text:'**'});event({type:'message'});event({type:'delta',text:rich('POPUP_TEXT')+'\n\n[waiting](https://exam'});},
    endPeer(){
      saved=[...history,{role:'user',text:'New popup task'},
        {role:'assistant',text:'',thinking:rich('POPUP_REASONING')+'\n\n**unfinished**'},
        {role:'assistant',text:rich('POPUP_FINAL'),phase:'final_answer'}];version++;
      event({type:'done',reply:rich('POPUP_FINAL')});event({type:'turn_finished',state:'done'});
      peerActive=false;peer?.close();peer=null;
    },
    restore(){releaseChildPageGate?.();childPageGate=null;releaseChildPageGate=null;window.fetch=originalFetch;peer?.close();peer=null;},
  };
}
