import { LocalVoiceTurnPlayback } from '../lib/voice/local-turn-playback';
import { voicePlayback } from '../lib/voice/tts/web-speech';

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

async function verify(): Promise<{ streams: number; finalTtsRequests: string[] }> {
  const intervals = new Set<number>();
  const originalInterval = window.setInterval.bind(window);
  const originalClear = window.clearInterval.bind(window);
  window.setInterval = ((...args: Parameters<typeof window.setInterval>) => {
    const id = originalInterval(...args);
    intervals.add(id);
    return id;
  }) as typeof window.setInterval;
  window.clearInterval = ((id?: number) => {
    if (id !== undefined) intervals.delete(id);
    originalClear(id);
  }) as typeof window.clearInterval;

  let streams = 0;
  try {
    for (const language of ['en', 'fr']) for (let turn = 0; turn < 50; turn++) {
      const spoken: string[] = [];
      let finishes = 0;
      let cancellations = 0;
      const playback = new LocalVoiceTurnPlayback({
        language, narration: 'normal',
        playback: {
          begin: () => {},
          push: text => spoken.push(text),
          finish: async () => { finishes++; },
          cancel: () => { cancellations++; },
          narrate: async text => { throw new Error(`Unexpected short-turn narration: ${text}`); },
        },
      });
      for (let event = 0; event < 10 + turn % 7; event++) {
        playback.markVoiceEngineEvent({ type: 'delta', text: language === 'fr'
          ? 'Vous voulez ouvrir la page. Je vais vérifier puis l’ouvrir.'
          : 'You want me to open the page. I will check and open it for you.' });
        playback.markVoiceEngineEvent({ type: 'tool', name: 'Read', input: { path: '/private/fixture' } });
      }
      check(spoken.length === 0, 'commentary or request echoes reached audio before completion');
      check(Number(intervals.size) === 1, 'each active local turn must own one narration timer');
      const final = language === 'fr' ? 'Page ouverte.' : 'Opened the page.';
      if (turn % 7 === 0) playback.markVoiceEngineEvent({ type: 'stopped' });
      else if (turn % 11 === 0) playback.markVoiceEngineEvent({ type: 'error' });
      playback.markVoiceEngineEvent({ type: 'done', reply: final });
      playback.markVoiceEngineEvent({ type: 'done', reply: final });
      const stopped = turn % 7 === 0 || turn % 11 === 0;
      check(JSON.stringify(spoken) === JSON.stringify(stopped ? [] : [final]),
        'only one canonical result may speak; Stop/error must prevent late results');
      await playback.finish();
      check(finishes === (stopped ? 0 : 1), 'only completed audio should drain');
      check(cancellations === (stopped ? 1 : 0), 'Stop/error must cancel the voice sink');
      check(Number(intervals.size) === 0, 'terminal streams must release their narration timer');
      streams++;
    }

    let lateCancellations = 0;
    const lateStop = new LocalVoiceTurnPlayback({
      language: 'en', narration: 'normal',
      playback: {
        begin: () => {}, push: () => {}, finish: async () => { throw new Error('Cancelled audio must not drain'); },
        cancel: () => { lateCancellations++; }, narrate: async () => {},
      },
    });
    lateStop.markVoiceEngineEvent({ type: 'done', reply: 'Completed.' });
    lateStop.markVoiceEngineEvent({ type: 'stopped' });
    lateStop.cancel();
    await lateStop.finish();
    check(lateCancellations === 1 && Number(intervals.size) === 0,
      'Stop after done must cancel queued audio and cleanup must be idempotent');

    const missingFinal = new LocalVoiceTurnPlayback({
      language: 'en', narration: 'normal',
      playback: {
        begin: () => { throw new Error('Unconfirmed output must not start audio'); },
        push: () => { throw new Error('Unconfirmed output must not speak'); },
        finish: async () => { throw new Error('No final answer should leave an audio sink to drain'); },
        cancel: () => {}, narrate: async () => {},
      },
    });
    missingFinal.markVoiceEngineEvent({ type: 'delta', text: 'I will check and report back.' });
    missingFinal.markVoiceEngineEvent({ type: 'done' });
    await missingFinal.finish();
    check(Number(intervals.size) === 0, 'missing final output must still release its timer');

    // Exercise the production PCM sink, not just the injected observer above.
    const finalTtsRequests: string[] = [];
    const originalFetch = window.fetch;
    window.fetch = async (input, init) => {
      if (String(input) === '/api/voice/tts') {
        finalTtsRequests.push(JSON.parse(String(init?.body)).text);
        return new Response(null, { status: 204 });
      }
      return originalFetch(input, init);
    };
    const context = new AudioContext();
    try {
      voicePlayback.configure({ tts: 'pcm', audioContext: context, voiceFilter: 'off' });
      for (const language of ['en', 'fr']) {
        const playback = new LocalVoiceTurnPlayback({ language, narration: 'off' });
        playback.markVoiceEngineEvent({ type: 'delta', text: 'I will check that for you.' });
        playback.markVoiceEngineEvent({ type: 'tool', name: 'Read' });
        const final = language === 'fr' ? 'Page ouverte.' : 'Opened the page.';
        playback.markVoiceEngineEvent({ type: 'done', reply: final });
        await playback.finish();
      }
      check(JSON.stringify(finalTtsRequests) === JSON.stringify(['Opened the page.', 'Page ouverte.']),
        'the actual TTS boundary must receive only canonical final answers');
    } finally {
      voicePlayback.cancel();
      window.fetch = originalFetch;
      await context.close();
    }
    return { streams, finalTtsRequests };
  } finally {
    window.setInterval = originalInterval;
    window.clearInterval = originalClear;
  }
}

Object.assign(window, { verifyVoiceResponsePolicy: verify });
