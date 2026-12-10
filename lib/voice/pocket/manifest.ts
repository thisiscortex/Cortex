import path from 'path';
import { CORTEX_DATA_DIR } from '@/lib/paths';

/**
 * The one local text-to-speech model Cortex keeps: Pocket TTS (Kyutai, CC BY 4.0).
 *
 * Qwen3-TTS was measured on an Apple M4 and rejected for Live voice (first audio
 * 1.4-7.6 s, RTF 1.7-3.5, no streaming; Pocket: 0.03-0.06 s, RTF 0.11-0.15,
 * streams) - see plans/shared-voice-and-runtime-store/README.md.
 *
 * Nothing here is bundled in the app except the daemon script and the 17 MB
 * cloned-voice state. The ~219 MB model + tokenizer are the pinned public
 * release asset below, downloaded once after consent into ONE place:
 *   ~/.cortex-ai-sessions-w3i/voice-tts/pocket-model/    (model.safetensors, tokenizer.model)
 *   ~/.cortex-ai-sessions-w3i/voice-tts/profiles/jarvis/ (pocket.safetensors)
 * The values mirror electron/voice-pocket-install.js and scripts/tts_pocket.py,
 * which verify the same hashes.
 */

export const POCKET_TTS_VERSION = '2.1.0';
export const POCKET_FEATURE_ID = 'voice-tts';
/** Identifies the local voice in the gate state; Pocket is not a Hugging Face repo, so it has no ledger key. */
export const POCKET_MODEL_KEY = 'release:thisiscortex/pocket-tts-model-weight-dist@pocket-tts-v2.1.0-english-1';

export const POCKET_RELEASE_URL =
  'https://github.com/thisiscortex/pocket-tts-model-weight-dist/releases/download/pocket-tts-v2.1.0-english-1/Pocket-English-model.tar.gz';
export const POCKET_RELEASE_HOSTS = ['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'];
export const POCKET_RELEASE_BYTES = 174_919_339;
export const POCKET_RELEASE_SHA256 = 'f860e83a96349ea3d7cae1be278cc13af45a88f4be65eab2157d0030bb089dea';

export const POCKET_MODEL_FILES: Readonly<Record<string, { bytes: number; sha256: string }>> = Object.freeze({
  'model.safetensors': { bytes: 219_029_196, sha256: '473f47d99560bd50eb8b4509d3cacfe7f316ab20bdca86505403a2e6a936a6e9' },
  'tokenizer.model': { bytes: 59_339, sha256: 'd461765ae179566678c93091c5fa6f2984c31bbe990bf1aa62d92c64d91bc3f6' },
});
/**
 * The pinned file list. Test builds (NODE_ENV=test + CORTEX_VOICE_TTS_TEST_MODEL_FILES, a JSON
 * object of the same shape) may substitute a tiny fixture so the download/install path is
 * exercised without 219 MB; production never reads that variable.
 */
export function pocketModelFiles(): Readonly<Record<string, { bytes: number; sha256: string }>> {
  const override = process.env.NODE_ENV === 'test' ? process.env.CORTEX_VOICE_TTS_TEST_MODEL_FILES : undefined;
  if (override) {
    try { return JSON.parse(override) as Record<string, { bytes: number; sha256: string }>; } catch { /* fall through to the pinned list */ }
  }
  return POCKET_MODEL_FILES;
}

export const POCKET_JARVIS_SHA256 = '3df5a2355cb6fa1fda5408d9099000ea966b741730ee320f6e6aadd4d7df75e5';

/** What the user is told: the extracted model, not the 175 MB archive that is deleted after install. */
export const POCKET_MODEL_BYTES = Object.values(POCKET_MODEL_FILES).reduce((sum, file) => sum + file.bytes, 0);

export interface PocketHost { platform: string; arch: string }

/** Pocket runs on Apple Silicon, Windows and Linux; only Intel Macs are unsupported (PyTorch wheels). */
export function pocketVoiceSupportReason(host: PocketHost = { platform: process.platform, arch: process.arch }): string | null {
  if (host.platform === 'darwin' && host.arch !== 'arm64') {
    return 'The offline voice needs an Apple Silicon Mac. Sign in with Codex for realtime voice, or add an OpenAI or ElevenLabs key for spoken replies.';
  }
  return null;
}

/** True only in a test build that redirected the voice state to a temp tree. */
export function voiceTtsRootIsolated(): boolean {
  const override = process.env.CORTEX_VOICE_TTS_ROOT;
  return process.env.NODE_ENV === 'test' && !!override && path.isAbsolute(override);
}

/** Test builds may redirect state; production uses this product's own state root. */
export function voiceTtsRoot(): string {
  if (voiceTtsRootIsolated()) return process.env.CORTEX_VOICE_TTS_ROOT as string;
  return path.join(CORTEX_DATA_DIR, 'voice-tts');
}

export function pocketModelDir(): string { return path.join(voiceTtsRoot(), 'pocket-model'); }
export function pocketProfilePath(): string { return path.join(voiceTtsRoot(), 'profiles', 'jarvis', 'pocket.safetensors'); }
export function pocketVenvDir(): string { return path.join(voiceTtsRoot(), '.venv'); }
export function pocketVenvPython(): string {
  return path.join(pocketVenvDir(), process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python3');
}
export function voiceTtsLockDir(): string { return path.join(voiceTtsRoot(), '.locks'); }
export function voiceTtsDaemonLockPath(): string { return path.join(voiceTtsRoot(), '.daemon.lock'); }
export function voiceConsentPath(): string { return path.join(voiceTtsRoot(), 'consent.json'); }
