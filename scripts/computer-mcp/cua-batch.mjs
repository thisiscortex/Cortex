import { BATCH_FIELDS, CUA_MUTATING_ACTIONS, MAX_BATCH_ACTIONS } from './cua-schema.mjs';
import { assertCuaActionAllowed } from './cua-policy.mjs';
import { cuaResponse } from './cua-response.mjs';

const positive = value => Number.isSafeInteger(value) && value > 0;
const coordinate = value => Number.isFinite(value) && Math.abs(value) <= 1_000_000;
const inRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

function requireValid(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { code: 'invalid_batch' });
}

function prepareStep(step, index, target, context) {
  requireValid(CUA_MUTATING_ACTIONS.includes(step?.action), 'Expected click, type, key, scroll or drag.');
  const fields = BATCH_FIELDS[step.action];
  requireValid(Object.keys(step).every(key => key === 'action' || fields.includes(key)),
    'Unexpected step field. Set the target and observation only on the batch.');
  const args = { ...step, ...target };
  assertCuaActionAllowed(args, context);
  context.guardAction(args);
  if (step.element !== undefined) {
    requireValid(positive(step.element) && step.x === undefined && step.y === undefined, 'Invalid element target.');
    context.resolveElement(args);
  } else if (['click', 'scroll', 'drag'].includes(step.action)) {
    const points = step.action === 'drag' ? [step.fromX, step.fromY, step.toX, step.toY] : [step.x, step.y];
    requireValid(index === 0 && points.every(coordinate), 'Only step one can use pixels from a fresh target image.');
    context.resolveCoordinates(args);
  }
  if (step.action === 'type') requireValid(typeof step.text === 'string' && step.text.length > 0
    && Buffer.byteLength(step.text) <= 4096, 'Invalid type text.');
  if (step.action === 'key') requireValid(typeof step.keyCombo === 'string' && step.keyCombo.trim()
    && step.keyCombo.length <= 64, 'Invalid key combo.');
  if (step.action === 'scroll') requireValid(Number.isFinite(step.amount)
    && [undefined, 'vertical', 'horizontal'].includes(step.axis), 'Invalid scroll.');
  requireValid([undefined, 'left', 'right', 'middle'].includes(step.button)
    && [undefined, 1, 2].includes(step.count), 'Invalid button or count.');
  requireValid((step.durationMs === undefined || inRange(step.durationMs, 0, 10000))
    && (step.steps === undefined || inRange(step.steps, 1, 200)), 'Invalid drag parameters.');
  return args;
}

// HUD only. Run each step through the same guarded, audited dispatcher as a
// single call. No nested batches, per-step targets, raw tokens or retries.
export async function runCuaBatch(args, context, dispatch) {
  const { actions, pid, windowId, observe, maxElements } = args;
  let steps;
  let index = 0;
  try {
    requireValid(Object.keys(args).every(key => ['action', 'actions', 'pid', 'windowId', 'observe', 'maxElements'].includes(key))
      && positive(pid) && positive(windowId), 'Provide one pid and windowId for the entire batch.');
    requireValid(Array.isArray(actions) && inRange(actions.length, 1, MAX_BATCH_ACTIONS), 'Expected 1–10 actions.');
    requireValid([undefined, 'ax', 'vision', 'som'].includes(observe)
      && !(context.imagePolicy === 'ax-only' && observe && observe !== 'ax')
      && (maxElements === undefined || inRange(maxElements, 1, 200)), 'Unsupported final observation.');
    // Apply the existing text policy to consecutive fragments as well.
    let typed = '';
    steps = actions.map((step, i) => {
      index = i;
      const prepared = prepareStep(step, i, { pid, windowId }, context);
      typed = step.action === 'type' ? typed + step.text : '';
      if (typed && typed !== step.text) assertCuaActionAllowed({ ...prepared, text: typed }, context);
      return prepared;
    });
  } catch (error) {
    return cuaResponse(error.code || 'invalid_batch', error.message, { action: 'batch', dispatched: 0, failedStep: index + 1 });
  }

  const results = [];
  for (const [i, step] of steps.entries()) {
    const last = i === steps.length - 1;
    const result = await dispatch(last && observe ? { ...step, observe, maxElements } : step);
    const info = JSON.parse(result.content[0].text);
    results.push({ step: i + 1, action: step.action, code: info.code, verdict: info.verdict });
    if (result.isError || info.verdict === 'escalate') {
      return cuaResponse('cua_batch_stopped', info.message, {
        action: 'batch', effect: 'unverifiable', results, failedStep: i + 1, skipped: steps.length - i - 1,
        required_next_action: 'Inspect fresh state. Earlier inputs may have taken effect. Never replay the batch.',
      });
    }
    if (last) {
      const response = cuaResponse('cua_batch_dispatched', 'Inspect fresh evidence to verify the requested effect.', {
        action: 'batch', effect: 'unverifiable', results, verdict: 'verify_fresh_state', delivery_mode: 'foreground', escalation: 'none',
        ...(info.observation_error ? { observation_error: info.observation_error } : {}),
        degraded: Boolean(info.degraded) || result.content.slice(1).some(block => block.type === 'text' && JSON.parse(block.text).verdict !== 'done'),
        required_next_action: observe ? info.required_next_action : 'Capture the target and check the requested effect.',
      }, false);
      response.content.push(...result.content.slice(1));
      return response;
    }
  }
}
