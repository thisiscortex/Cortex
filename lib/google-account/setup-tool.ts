import { GOOGLE_ACCOUNT_SCOPES } from './google-cloud-host';
import { googleSetupBridge, type GoogleSetupState } from './setup-bridge';

type Cloud = {
  status(verify: boolean): Promise<unknown>;
  call(name: string, args: object): Promise<{ json?: unknown; isError?: boolean }>;
};

const NEXT: Record<GoogleSetupState['phase'], string> = {
  idle: 'No setup is running. Call with action "start".',
  preparing: 'Cortex is working in the Internal Browser tab. Call "status" now; it waits for progress by itself.',
  'sign-in': 'Tell the user in one short sentence to sign in to Google in the Internal Browser tab, then call "status" right away.',
  terms: 'Tell the user to read and accept the Google terms in that tab, then call "status" right away.',
  assist: 'Cortex cannot do this step (see reason). Tell the user to finish it in that tab; setup continues by itself. Then call "status" right away. Do not click or type in the tab yourself.',
  'choose-project': 'The account is at its project limit. Ask the user which of these projects to use, then call with action "choose_project".',
  ready: 'The Cloud project and client are saved.',
  error: 'Setup stopped (see reason). Tell the user, then "start" again if they want to retry.',
};

// Keep calling until there is something to open: the user is never asked to
// type "continue" just so the agent looks again.
const KEEP_GOING = ' Keep calling until the phase is consent or an error; do not end your turn or ask the user to say continue.';
const WAITING = new Set<GoogleSetupState['phase']>(['preparing', 'sign-in', 'terms', 'assist']);
const STATUS_WAIT_MS = 90_000;

/** Holds a "status" call until the setup moves to another step, or a while passes. */
async function nextState(waitMs: number): Promise<GoogleSetupState> {
  const first = await googleSetupBridge('status');
  let state = first;
  const until = Date.now() + waitMs;
  while (WAITING.has(state.phase) && state.phase === first.phase && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    state = await googleSetupBridge('status');
  }
  return state;
}

/** What an agent may do when this tool fails: report it, not improvise. */
const FAILED = 'Tell the user the error code and that they can use Settings → Google Account → Connect Google. Do not operate Settings, the screen or the browser yourself, and do not ask for computer control.';

async function consent(cloud: Cloud, account?: string) {
  const result = await cloud.call('google_cloud_authorize', {
    scopes: [...GOOGLE_ACCOUNT_SCOPES], ...(account ? { expectedEmail: account } : {}),
  });
  if (result.isError) return { isError: true, json: result.json };
  const authUrl = (result.json as { authUrl?: string })?.authUrl;
  try {
    await googleSetupBridge('open-consent', { url: authUrl });
  } catch {
    return { json: { phase: 'consent', authUrl, next: 'Open authUrl once with browser_navigate and let the user approve. Then check google_cloud_status.' } };
  }
  return { json: {
    phase: 'consent',
    next: 'The Google consent page is now open in the Internal Browser tab. Ask the user to choose Allow there, then check google_cloud_status until it is authorized. Do not open anything yourself, and do not send them to Settings.',
  } };
}

/** The `google_cloud_setup` tool: an agent-started fallback for Settings → Connect Google. */
export async function runGoogleSetupTool(cloud: Cloud, args: Record<string, unknown>, approve: () => Promise<boolean>, waitMs = STATUS_WAIT_MS) {
  const action = args.action;
  try {
    let state: GoogleSetupState;
    if (action === 'start') {
      const connection = await cloud.status(false) as { client?: unknown; authorized?: boolean };
      // A saved client only needs consent. `repair` re-runs the console setup,
      // for a missing API or a client Google no longer accepts.
      if (connection.client && args.repair !== true) return await consent(cloud);
      if (!await approve()) return { isError: true, json: { error: 'approval_denied' } };
      state = await googleSetupBridge('start');
    } else if (action === 'choose_project') {
      if (typeof args.projectId !== 'string' || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(args.projectId)) {
        return { isError: true, json: { error: 'invalid_project' } };
      }
      state = await googleSetupBridge('choose-project', { projectId: args.projectId });
    } else if (action === 'status') {
      state = await nextState(waitMs);
    } else if (action === 'cancel') {
      state = await googleSetupBridge(action);
    } else {
      return { isError: true, json: { error: 'invalid_action' } };
    }
    if (state.phase === 'ready') {
      const result = await consent(cloud, state.account);
      // Handed over: a later "status" must not start a second consent.
      if (!result.isError) await googleSetupBridge('cancel');
      return result;
    }
    return { json: { ...state, next: NEXT[state.phase] + (WAITING.has(state.phase) ? KEEP_GOING : '') } };
  } catch (error) {
    // Keep the real cause in the app log; the agent only sees a stable code.
    console.warn('[google-setup] tool failed', action, error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 200) : typeof error);
    const code = error instanceof Error && /^google_[a-z_]+$/.test(error.message) ? error.message : 'google_setup_unavailable';
    return { isError: true, json: { error: code, next: FAILED } };
  }
}
