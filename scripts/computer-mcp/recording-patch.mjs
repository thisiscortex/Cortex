// Patch helper for learn-mode recordings: turn a recorded run into an
// editable step program without rewriting the whole JSON by hand.
// Pure (no fs): the MCP server loads/saves, this module only transforms.
export function patchRecordingStep(recording, stepNumber, patch) {
  if (!recording || !Array.isArray(recording.steps)) {
    throw new Error('Recording has no steps array.');
  }
  const n = Math.round(Number(stepNumber));
  if (!Number.isFinite(n) || n < 1 || n > recording.steps.length) {
    throw new Error(`Step ${stepNumber} is out of range (recording has ${recording.steps.length} steps).`);
  }
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('Patch must be an object like { args: {...} }.');
  }
  const hasArgs = patch.args !== undefined;
  const hasNote = patch.note !== undefined;
  if (!hasArgs && !hasNote) {
    throw new Error('Patch needs at least one of: args, note.');
  }
  if (hasArgs && (!patch.args || typeof patch.args !== 'object' || Array.isArray(patch.args))) {
    throw new Error('Patch args must be an object; it is shallow-merged into the step args.');
  }
  if (hasNote && typeof patch.note !== 'string') {
    throw new Error('Patch note must be a string.');
  }

  const index = n - 1;
  const steps = recording.steps.slice();
  const step = { ...(steps[index] ?? {}) };
  if (hasArgs) step.args = { ...((step.args && typeof step.args === 'object') ? step.args : {}), ...patch.args };
  step.edited = {
    ...((step.edited && typeof step.edited === 'object') ? step.edited : {}),
    at: new Date().toISOString(),
    ...(hasNote ? { note: patch.note } : {}),
  };
  steps[index] = step;
  return { ...recording, steps };
}
