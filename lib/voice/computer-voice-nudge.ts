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
