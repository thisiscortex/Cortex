import { isMutatingCuaAction, CUA_ACTIONS } from './cua-schema.mjs';

/**
 * Stage B: the exact read-only gate. Kept unchanged and still exported --
 * scripts/verify-cua-driver-mcp.mjs exercises it directly -- but no longer
 * the only gate a mutating call passes through; see assertCuaActionAllowed.
 */
export function assertReadOnlyCuaAction(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args) || isMutatingCuaAction(args.action)) {
    throw new Error('computer_use only permits read-only actions in this milestone.');
  }
  if (args.mode && !['som', 'vision', 'ax'].includes(args.mode)) throw new Error('computer_use capture mode is invalid.');
}

/**
 * Mutation eligibility is a host capability decision, independent of whether
 * the active model consumes screenshots or AX-only captures. Every canonical
 * local provider gets the same per-session Computer opt-in; image routing is
 * handled separately by CC_IMAGE_POLICY.
 */
const CUA_MUTATION_BY_PROVIDER = Object.freeze({
  claude: true,
  codex: true,
  meta: true,
  local: true,
  antigravity: true,
  grok: true,
  kimi: true,
});

export function providerCanMutateCua(provider) {
  return CUA_MUTATION_BY_PROVIDER[provider] === true;
}

// Hermes-derived hard blocks (destructive key combos, shell patterns in typed
// text). "Hard" means refused outright -- unlike an ordinary mutating tool
// call, which only goes through cua-server.mjs's local rate-limit/stop-file
// gate, there is no approval path that lets one of these through.
const DESTRUCTIVE_KEY_COMBOS = new Set([
  'backspace+cmd+shift',
  'backspace+cmd+option',
  'cmd+ctrl+q',
  'cmd+q+shift',
  'cmd+option+q+shift',
  'l+win',
  'ctrl+delete+option',
  'ctrl+del+option',
  'f4+option',
]);

function normalizeKeyCombo(value) {
  const aliases = { command: 'cmd', control: 'ctrl', alt: 'option', opt: 'option', windows: 'win', super: 'win', meta: 'win', '⌘': 'cmd', '⌥': 'option', '⇧': 'shift', '⌃': 'ctrl' };
  return String(value || '').toLowerCase().split(/[+-]/)
    .map((part) => part.trim()).filter(Boolean)
    .map((part) => aliases[part] || part).sort().join('+');
}

// Ported from lib/voice/approval.ts's DESTRUCTIVE regex (the spoken-command
// destructive guard already shipped for voice approvals), widened with a
// couple of computer-use-specific signatures. Same intent: catch the shape
// of a destructive shell/system command being typed in the background, not
// just spoken aloud.
const DESTRUCTIVE_TEXT_PATTERNS = [
  /curl\s+[^|]*\|\s*(?:bash|sh)/i,
  /wget\s+[^|]*\|\s*bash/i,
  /\bsudo\s+rm\s+-[rf]/i,
  /\brm\s+-rf\s+\/\s*$/i,
  /:\s*\(\)\s*\{\s*:\|:\s*&\s*\}/i,
];

export function isDestructiveKeyCombo(keyCombo) {
  return DESTRUCTIVE_KEY_COMBOS.has(normalizeKeyCombo(keyCombo));
}

export function isDestructiveTypedText(text) {
  return DESTRUCTIVE_TEXT_PATTERNS.some((pattern) => pattern.test(String(text || '')));
}

/**
 * Full Stage F gate. Read actions pass through the exact Stage B check
 * above; mutating actions additionally require mutation to be enabled for
 * this host+provider (both host-derived, never model-suppliable) and must
 * clear the hard blocks. Never bypassed by any caller-supplied flag.
 */
function policyError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function assertCuaActionAllowed(args, context) {
  if (!args || typeof args !== 'object' || Array.isArray(args) || typeof args.action !== 'string' || !CUA_ACTIONS.includes(args.action)) {
    throw policyError('computer_use action is invalid.', 'invalid_action');
  }
  if (args.mode !== undefined && !['som', 'vision', 'ax'].includes(args.mode)) {
    throw policyError('computer_use capture mode is invalid.', 'invalid_request');
  }
  if (!isMutatingCuaAction(args.action)) return;

  if (!context?.mutationEnabled) {
    throw policyError('Computer-use mutation is disabled for this session.', 'mutation_disabled');
  }
  if (!providerCanMutateCua(context?.provider)) {
    throw policyError('This provider is not permitted to use computer-use mutation.', 'provider_not_allowed');
  }
  if (args.action === 'key' && isDestructiveKeyCombo(args.keyCombo)) {
    throw policyError(`computer_use refuses the destructive key combo "${args.keyCombo}".`, 'destructive_key_blocked');
  }
  if (args.action === 'type' && isDestructiveTypedText(args.text)) {
    throw policyError('computer_use refuses to type text matching a destructive command pattern.', 'destructive_text_blocked');
  }
}
