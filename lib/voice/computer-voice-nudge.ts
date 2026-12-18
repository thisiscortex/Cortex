// One-tap computer-control nudge for realtime voice (Skydive-style UX).
// Voice turns already carry the computerControl flag; this decides when the
// composer should offer enabling it mid-call instead of burying the toggle
// two menus deep.

// The realtime flag is captured once at call creation, so the Dive button
// carries its own override for the call being started (persisting the
// session setting alone would only apply to the NEXT call).
export function diveVoiceComputerControl(voiceComputerControl: boolean, diveRequested: boolean): boolean {
  return diveRequested === true || voiceComputerControl === true;
}
// A Dive turn is its own mode, not just computer-on: the marker travels with
// the call so the stage brands itself Dive (never Jarvis) and downstream
// narration knows which turns to caption on screen.
export function isDiveVoiceTurn(diveRequested: boolean): boolean {
  return diveRequested === true;
}
// Captions narrate Skydive-style on-screen text for every tool event of a
// Dive turn; other turns stay silent. The caption module itself skips
// non-computer tools and secrets, so the gate here stays deliberately thin.
export function shouldCaptionDiveTool(dive: boolean, eventType: string): boolean {
  return dive === true && eventType === 'tool';
}
// The model sometimes drives computer tools through an `exec` JS wrapper
// instead of calling them directly. Those wrapped calls must caption too,
// or the turn goes visibly silent while still driving.
export function isDiveComputerExec(toolName: string, input: unknown): boolean {
  return toolName === 'exec' && typeof input === 'string'
    && (input.includes('computer_use') || input.includes('computer_control'));
}
// The screen poll (socket + warm cache) runs only for Dive turns: one
// idempotent publisher per machine, so manual computer turns never pay for
// or disturb it.
export function shouldEnsureDivePublisher(dive: boolean): boolean {
  return dive === true;
}
export function shouldShowComputerVoiceNudge({
  voiceActive,
  computerControlOn,
  canEnable,
}: {
  voiceActive: boolean;
  computerControlOn: boolean;
  canEnable: boolean;
}): boolean {
  return voiceActive === true && computerControlOn !== true && canEnable === true;
}
