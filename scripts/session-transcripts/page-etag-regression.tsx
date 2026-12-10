import React, { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { WorkerTranscriptChatBridge } from '../../components/session-workspace/WorkerTranscriptChatBridge';
import { WorkerTranscriptPanel } from '../../components/session-workspace/WorkerTranscriptPanel';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

/** Real consumer mounts prove validator lifetime, publication, and epoch resets. */
export async function verifyConditionalWorkerConsumers(assertions: string[]) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const original = window.fetch;
  const reads: { url: string; etag: string | null; status: number }[] = [];
  let version = 1;
  let bridgePublications = 0;
  let panelRenders = 0;
  let changeEpoch: (() => void) | undefined;
  window.fetch = async (input, init) => {
    const url = String(input);
    const etag = new Headers(init?.headers).get('if-none-match');
    const tag = `"conditional-${version}"`;
    const status = etag === tag ? 304 : 200;
    reads.push({ url, etag, status });
    if (status === 304) return new Response(null, { status, headers: { ETag: tag } });
    return Response.json({
      schemaVersion: 1, generation: `generation-${version}`,
      items: [{ position: 0, itemId: `item-${version}`, message: { role: 'assistant', text: `conditional visible ${version}` }, fragmentedFields: [] }],
      fragments: [], operations: [], pagination: { totalItems: 1, totalEntries: 1, start: 0, nextCursor: null },
      conversation: { cwd: '/conditional', lifecycle: { status: 'inactive', persistedActiveTurn: false }, title: { status: 'available', value: 'Conditional' }, representationRevision: `representation-${version}` },
    }, { headers: { ETag: tag } });
  };
  function Probe() {
    const [epoch, setEpoch] = useState(0);
    changeEpoch = () => setEpoch(value => value + 1);
    const onSnapshot = useCallback(() => { bridgePublications++; }, []);
    return <>
      <WorkerTranscriptChatBridge url="/conditional/bridge" conversationKey="conditional" navigationEpoch={epoch} sendEpoch={epoch} onSnapshot={onSnapshot} />
      <WorkerTranscriptPanel url="/conditional/panel" navigationEpoch={epoch} sendEpoch={epoch} intervalMs={1000} buildEarlierUrl={() => null}>
        {value => { panelRenders++; return <span>{value.messages.map(message => message.text).join(',')}</span>; }}
      </WorkerTranscriptPanel>
    </>;
  }
  try {
    root.render(<Probe />);
    await wait(100);
    check(host.textContent?.includes('conditional visible 1'), 'panel did not publish initial data');
    const initialPanelRenders = panelRenders;
    for (let i = 0; i < 3; i++) { window.dispatchEvent(new Event('focus')); await wait(50); }
    check(reads.filter(read => read.status === 304).length >= 6, 'both consumers must send validators on unchanged refresh');
    check(bridgePublications === 1 && panelRenders === initialPanelRenders, '304 republished or rendered an unchanged consumer');
    version = 2;
    const appendAt = performance.now();
    window.dispatchEvent(new Event('focus'));
    await wait(80);
    check(host.textContent?.includes('conditional visible 2') && Number(bridgePublications) === 2, 'changed data did not reach both consumers');
    check(performance.now() - appendAt <= 1500, 'changed consumer publication exceeded freshness deadline');
    const before = reads.length;
    changeEpoch!();
    await wait(100);
    const epochReads = reads.slice(before);
    check(epochReads.length >= 2 && epochReads.every(read => read.etag === null && read.status === 200), 'navigation/send epoch reused a validator');
    assertions.push('Bridge and Panel: 304 causes zero consumer renders/publications; append reaches both; navigation/send epochs force fresh 200');
  } finally {
    root.unmount(); host.remove(); window.fetch = original;
  }
}
