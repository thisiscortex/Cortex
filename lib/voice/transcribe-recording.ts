/**
 * One-shot microphone transcription for compact mic controls.
 *
 * ChatGPT's transcription endpoint (via the Codex login) is tried first because
 * it is fast and accurate; local Whisper is the fallback when Codex is logged
 * out, the private endpoint rejects the request, or the network is down. When
 * both fail, the local error is surfaced because it is the actionable one
 * (e.g. the Whisper model is not installed).
 */

const CODEX_ENDPOINT = '/api/codex/transcribe';
const LOCAL_ENDPOINT = '/api/local/transcribe';
const FILE_NAME = 'whisper.webm';

async function postRecording(endpoint: string, blob: Blob, durationMs: number): Promise<string> {
  const form = new FormData();
  form.append('file', blob, FILE_NAME);
  form.append('duration_ms', String(Math.max(0, Math.round(durationMs))));
  const res = await fetch(endpoint, { method: 'POST', body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Transcription failed');
  return typeof data.text === 'string' ? data.text.trim() : '';
}

export async function transcribeRecording(blob: Blob, durationMs: number): Promise<string> {
  try {
    return await postRecording(CODEX_ENDPOINT, blob, durationMs);
  } catch (error) {
    console.warn('[voice] ChatGPT transcription failed; falling back to local Whisper', error);
  }
  return postRecording(LOCAL_ENDPOINT, blob, durationMs);
}
