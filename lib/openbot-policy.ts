/**
 * Whether a bot may take one particular action on one particular page.
 *
 * A port of OpenBot's `server/src/computer/policy.ts` (pinned commit, see
 * lib/openbot-shell.ts), because Cortex does not run OpenBot's server and the
 * policy engine is the part of that server worth having. Kept from it: CEL
 * expressions, deny-before-allow, `dry-run` vs `enforce`, default-deny, and
 * fail-closed evaluation, so a rule written for an OpenBot deployment means the
 * same thing here.
 *
 * Dropped from it: the `mcp` context. Upstream evaluates third-party MCP calls
 * through the same engine because it brokers grants for other people's servers.
 * Cortex does not — the only tools that reach a bot here are the ones in
 * scripts/openbot-mcp/server.mjs, which are browser, file and shell actions and
 * are already covered by the intents below. Re-add it alongside a grant table,
 * not before.
 *
 * Precedence: deny beats allow. A rule that removes permission must never be
 * defeated by a broader rule that grants it, or nobody can reason about what
 * they have forbidden.
 */
import { evaluate } from 'cel-js';
import fs from 'fs';
import path from 'path';
import { OPENBOT_DATA_DIR } from './paths';

export type PolicyMode = 'dry-run' | 'enforce';

export interface ActionPolicy {
  /**
   * `enforce` blocks. `dry-run` decides and records, and lets everything through.
   *
   * Dry-run exists so a rule can be written against real traffic and read back
   * out of the activity log before it starts refusing anybody's work.
   */
  mode: PolicyMode;
  /** Evaluated first. Any expression true means refused, whatever `allow` says. */
  deny: string[];
  /** Any expression true means permitted. Empty means nothing is permitted. */
  allow: string[];
}

/**
 * What a rule can be written against.
 *
 * `element` is resolved from the snapshot Cortex itself fetched, never from
 * what the caller claimed it was clicking. A policy that decides on a
 * model-supplied label is decoration: the point is that "do not click Submit"
 * cannot be evaded by calling it something else in the request.
 */
export interface PolicyContext {
  tool: { name: string };
  bot: { id: string };
  page: { url: string; host: string };
  element?: { ref: string; role: string; name: string; type?: string };
  /**
   * The key a keypress action is about to press.
   *
   * Without this a rule about clicking is bypassed: a bot refused at a "Submit
   * order" button presses Enter in the form instead and the order goes through.
   * A form has three doors and this covers two of them, which is why the
   * Boundaries preset names both the key tool and the type tool.
   */
  key?: string;
  /**
   * What the action does, rather than which tool was called.
   *
   * `tool.name` describes mechanism, and mechanism is a poor proxy for effect:
   * a button is activated by a click OR Enter OR Space, so a rule naming the
   * click tool covers one activation path out of three.
   */
  intent?:
    | 'activate'
    | 'type'
    | 'navigate'
    | 'read'
    | 'read_file'
    | 'write_file'
    | 'list_files'
    | 'run_command';
  /**
   * The file an action is aimed at, as the bot asked for it, relative to its
   * workspace. Containment is not policy — a path that tries to escape the
   * workspace is refused by the computer itself and is not negotiable. A rule
   * here is about which files inside the workspace a given bot may touch.
   *
   * `name` and `extension` are split out because the rules people actually want
   * are "nothing called *.env" and "nothing under credentials/", and making
   * somebody write string surgery in CEL for that guarantees subtly wrong rules.
   */
  file?: { path: string; name: string; extension: string };
  /**
   * The command a bot is about to run, verbatim.
   *
   * Matching on command text is a filter, not a boundary — a command can be
   * written a hundred ways. The boundary is the container it runs in. This is
   * the field for the blunt and useful `intent == "run_command"`, which is how
   * a host says its bots do not get a shell.
   */
  command?: string;
}

export interface PolicyDecision {
  allowed: boolean;
  mode: PolicyMode;
  /** Which expression decided it, so the activity row can say why. */
  matched: string | null;
  /** Which list it came from. `default` means nothing matched and the floor applied. */
  source: 'deny' | 'allow' | 'default';
  /** True when the action should actually be carried out. False for a refusal in `enforce`. */
  forward: boolean;
  /** Why, in words that go in front of a person. */
  reason: string;
}

export const POLICY_FILE = path.join(OPENBOT_DATA_DIR, 'policy.json');

/**
 * The shipped floor, stated explicitly rather than left to a default.
 *
 * Same as upstream's: permissive. A bot that may do nothing is not a bot, and
 * the useful restrictions are the ones somebody wrote for their own situation.
 * The dashboard offers `BOUNDARIES_PRESET` as one click for the common one.
 */
export const DEFAULT_POLICY: ActionPolicy = { mode: 'enforce', deny: [], allow: ['true'] };

/**
 * "Never let a bot submit a form."
 *
 * Names both keypress paths as well as the button, because a browser submits
 * from Enter in any field of a form and the element a keypress names is the
 * field, not the form. Lifted from upstream's own `.env.example`.
 */
export const BOUNDARIES_PRESET: ActionPolicy = {
  mode: 'enforce',
  deny: [
    '(intent == "activate" && contains(element.name, "submit")) || ((tool.name == "computer_key" || tool.name == "computer_type") && key == "Enter")',
  ],
  allow: ['true'],
};

function normalizeExpressions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0);
}

export function normalizePolicy(raw: unknown): ActionPolicy {
  const record = (raw && typeof raw === 'object') ? raw as Record<string, unknown> : {};
  return {
    mode: record.mode === 'dry-run' ? 'dry-run' : 'enforce',
    deny: normalizeExpressions(record.deny),
    allow: normalizeExpressions(record.allow),
  };
}

export function loadPolicy(): ActionPolicy {
  try {
    return normalizePolicy(JSON.parse(fs.readFileSync(POLICY_FILE, 'utf8')));
  } catch {
    return DEFAULT_POLICY;
  }
}

export function savePolicy(raw: unknown): ActionPolicy {
  const policy = normalizePolicy(raw);
  // Reject a policy that cannot be evaluated rather than storing it and
  // discovering at the next action that every rule in it fails closed.
  for (const expression of [...policy.deny, ...policy.allow]) {
    const check = evaluateExpression(expression, sampleContext(), false);
    if (check.error) {
      throw new Error(`That rule is not a usable expression: ${expression} — ${check.error}`);
    }
  }
  fs.mkdirSync(OPENBOT_DATA_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(POLICY_FILE, JSON.stringify(policy, null, 2), { mode: 0o600 });
  return policy;
}

/** A context with every field present, for validating a rule before it is stored. */
function sampleContext(): PolicyContext {
  return {
    tool: { name: 'computer_click' },
    bot: { id: 'sample' },
    page: { url: 'https://example.com/', host: 'example.com' },
    element: { ref: 'e1', role: 'button', name: 'Submit', type: 'submit' },
    key: 'Enter',
    intent: 'activate',
    file: { path: 'notes.txt', name: 'notes.txt', extension: 'txt' },
    command: 'ls',
  };
}

/**
 * String helpers, registered as CEL globals.
 *
 * cel-js 0.8.2 implements no string methods at all — `element.name.contains(…)`
 * raises "Unknown method: contains", as do `startsWith`, `endsWith` and
 * `matches`. These globals are what make substring rules enforceable with the
 * installed CEL version. Both are case-insensitive, so "never click submit"
 * also catches a button labelled "SUBMIT".
 */
const POLICY_FUNCTIONS: Record<string, CallableFunction> = {
  contains: (haystack: unknown, needle: unknown) =>
    String(haystack).toLowerCase().includes(String(needle).toLowerCase()),
  matches: (value: unknown, pattern: unknown) => {
    try {
      return new RegExp(String(pattern), 'i').test(String(value));
    } catch {
      // An unparseable regex is a broken rule, not a match. The caller treats a
      // thrown expression as fail-closed, so returning false here would quietly
      // weaken a deny rule; throw instead.
      throw new Error(`not a valid pattern: ${String(pattern)}`);
    }
  },
};

/**
 * Every field present, whatever this action was.
 *
 * cel-js throws on an identifier that is not in the context rather than reading
 * it as null, and a throw is fail-closed — so a deny rule mentioning
 * `element.name` would refuse EVERY action that has no element: navigation,
 * file reads, a shell command. The shipped Boundaries preset mentions exactly
 * that, so without this it blocks everything rather than form submissions, and
 * it does so with a decision that looks correct in the trail.
 *
 * Filling the blanks is what upstream does too, and for the same reason: a rule
 * written about a page should evaluate to false on a file action, not be
 * unevaluable. Empty strings are also what the refusal wording below expects,
 * so an absent element still reads as "a click action" rather than an empty
 * pair of quotation marks.
 */
function fillContext(context: PolicyContext): PolicyContext {
  return {
    ...context,
    element: context.element ?? { ref: '', role: '', name: '', type: '' },
    key: context.key ?? '',
    file: context.file ?? { path: '', name: '', extension: '' },
    command: context.command ?? '',
    intent: context.intent ?? 'read',
  };
}

function evaluateExpression(
  expression: string,
  context: PolicyContext,
  onError: boolean,
): { value: boolean; error?: string } {
  try {
    const result = evaluate(
      expression,
      context as unknown as Record<string, unknown>,
      POLICY_FUNCTIONS,
    );
    if (typeof result === 'boolean') return { value: result };
    // `"Submit order"` is valid CEL: it parses, it evaluates, and it answers
    // with a string, which is not an answer to "does this rule apply". That is
    // what somebody writes who reads the deny list as a list of labels, and
    // reading it as "no match" would let the action through under the
    // permissive allow rule with nothing recorded. So anything that is not a
    // boolean takes the same fail-closed path as a throw. False is a real
    // answer and stays one.
    return {
      value: onError,
      error: `expected a true or false answer, got ${result === null ? 'null' : typeof result}`,
    };
  } catch (error) {
    return { value: onError, error: String(error) };
  }
}

/**
 * Evaluate one expression. Never throws.
 *
 * `onError` decides what a broken expression means, because the safe answer
 * differs by list: a broken `allow` must not permit, and a broken `deny` must
 * not stop denying.
 */
function matchesRule(expression: string, context: PolicyContext, onError: boolean): boolean {
  const { value, error } = evaluateExpression(expression, context, onError);
  if (error) {
    console.error(JSON.stringify({
      type: 'openbot-policy-expression-error',
      expression,
      error,
      treatedAs: onError,
    }));
  }
  return value;
}

/**
 * Decide whether this action may run.
 *
 * An absent policy denies. A host that has not said what its bots may do has
 * not said "anything"; the safe reading of silence is "nothing". The shipped
 * configuration therefore states its permissions explicitly, so what a bot may
 * do is always something somebody wrote down.
 */
export function evaluateActionPolicy(
  policy: ActionPolicy | null | undefined,
  context: PolicyContext,
): PolicyDecision {
  const mode: PolicyMode = policy?.mode ?? 'enforce';
  const deny = policy?.deny ?? [];
  const allow = policy?.allow ?? [];
  const full = fillContext(context);

  // Deny first, and a broken deny expression still denies. One typo therefore
  // blocks the action rather than admitting it: the failure is loud, immediate
  // and safe.
  for (const expression of deny) {
    if (matchesRule(expression, full, true)) {
      return {
        allowed: false,
        mode,
        matched: expression,
        source: 'deny',
        forward: mode === 'dry-run',
        reason: describeRefusal(context, expression),
      };
    }
  }

  for (const expression of allow) {
    if (matchesRule(expression, full, false)) {
      return {
        allowed: true,
        mode,
        matched: expression,
        source: 'allow',
        forward: true,
        reason: 'Permitted by policy.',
      };
    }
  }

  return {
    allowed: false,
    mode,
    matched: null,
    source: 'default',
    forward: mode === 'dry-run',
    reason: 'No rule in this policy permits that action, so it was refused. Add one in OpenBot → Policy.',
  };
}

/** A refusal a person can act on: what was refused, and on what. */
function describeRefusal(context: PolicyContext, expression: string): string {
  // A command is described by the command. Falling through to the page branch
  // would produce "a run_command action on " with an empty host.
  if (context.command) {
    return `Policy does not allow that: the command \`${context.command}\` is blocked by the rule \`${expression}\`.`;
  }
  // A file refusal must not be phrased as happening "on <host>": the workspace
  // has nothing to do with whatever page the browser happens to be showing, and
  // saying so sends somebody to the wrong place.
  if (context.file?.path) {
    return `Policy does not allow that: the file ${context.file.path} is blocked by the rule \`${expression}\`.`;
  }
  const what = context.element?.name
    ? `“${context.element.name}”`
    : `a ${context.tool.name.replace('computer_', '')} action`;
  return `Policy does not allow that: ${what} on ${context.page.host || 'this page'} is blocked by the rule \`${expression}\`.`;
}
