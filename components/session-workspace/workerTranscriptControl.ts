/** Unknown worker lifecycle must not grant Send ownership to the renderer. */
export function workerTranscriptLifecycleBlocksSend(
  lifecycle: 'active' | 'inactive' | 'unavailable' | undefined,
  providerTurnActive: boolean | undefined,
): boolean {
  return lifecycle === 'unavailable' || providerTurnActive === true;
}
