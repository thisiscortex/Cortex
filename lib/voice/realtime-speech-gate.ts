const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object'
  && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Legacy suppression policy retained for compatibility regression only.
 * Ordinary native voice no longer uses gain gating: frameless media/control
 * timing cannot safely separate a preamble from its trailing words. */
export class RealtimeSpeechGate {
  private userSequence = 0;
  private readonly userTurns = new Map<string, number>();
  private readonly completedUserTurns = new Set<string>();
  /** SSE results may arrive before their WebRTC delegation frame. */
  private readonly availableResults = new Set<number>();
  private pendingSequence = 0;
  private resultAvailable = false;
  private hostSpeechUntil = 0;
  private hostTurnUntil = 0;
  private lastHostCueAt = -Infinity;
  private assistantTurn = '';
  private blockedTurn = false;
  private blockedChunk = false;
  private readonly suppressedTranscripts: string[] = [];

  isMuted(now = Date.now()): boolean {
    // Frameless v3 can put the preamble and the verified answer in one
    // assistant turn. Once this exact user turn's host result arrives, waiting
    // for turn.done swallows that answer completely. Manual Deaf is separate.
    if (this.resultAvailable) return false;
    return this.blockedTurn || this.blockedChunk
      || (this.pendingSequence > 0 && !this.resultAvailable
        && now >= this.hostSpeechUntil && now >= this.hostTurnUntil);
  }

  /** The client schedules an expiry only for an actual, bounded host utterance. */
  get hostSpeechDeadline(): number { return Math.max(this.hostSpeechUntil, this.hostTurnUntil); }

  /** Returns false for assistant events that belong to suppressed audio. */
  onRealtimeEvent(value: unknown, now = Date.now()): boolean {
    if (!value || typeof value !== 'object') return true;
    const event = object(value);
    const turn = object(event.turn);
    if ((event.type === 'turn.created' || event.type === 'turn.done') && turn?.role === 'user') {
      const id = typeof turn.id === 'string' ? turn.id : '';
      if (!id) return true;
      if (!this.userTurns.has(id)) {
        this.userTurns.set(id, ++this.userSequence);
        // A new conversational turn can be small talk. Its own delegation,
        // if any, seals output again before the handoff's preamble begins.
        this.pendingSequence = 0;
        this.resultAvailable = false;
        this.hostSpeechUntil = 0;
        this.hostTurnUntil = 0;
        this.assistantTurn = '';
        this.blockedTurn = false;
        this.blockedChunk = false;
      }
      if (event.type === 'turn.done' && !this.completedUserTurns.has(id)) {
        this.completedUserTurns.add(id);
        this.userSequence = Math.max(this.userSequence, this.userTurns.get(id)!);
      }
      if (this.userTurns.size > 64) {
        const oldest = this.userTurns.keys().next().value!;
        this.userTurns.delete(oldest);
        this.completedUserTurns.delete(oldest);
      }
    }
    if (event.type === 'delegation.created') {
      const userId = object(event.item).user_bidi_turn_id;
      this.pendingSequence = (typeof userId === 'string' ? this.userTurns.get(userId) : undefined)
        ?? (this.pendingSequence || Math.max(1, this.userSequence));
      this.resultAvailable = this.availableResults.has(this.pendingSequence);
      this.hostSpeechUntil = 0;
      this.hostTurnUntil = 0;
      // Suppress uncued speech until a matching host result is available.
      if (this.assistantTurn) this.blockedTurn = true;
    }
    if (event.type === 'output_transcript.added') {
      const muted = this.isMuted(now);
      // The first transcript chunk can precede turn.created by a few ms.
      if (muted) this.blockedChunk = true;
      return !muted;
    }
    if ((event.type === 'turn.created' || event.type === 'turn.done') && turn?.role === 'assistant') {
      if (event.type === 'turn.created') {
        const nextTurn = typeof turn.id === 'string' ? turn.id : '';
        // An interrupted assistant need not emit turn.done. Its suppression
        // belongs to that sentence, not every subsequent assistant turn.
        if (nextTurn && nextTurn !== this.assistantTurn) {
          this.blockedTurn = false;
          if (this.assistantTurn) this.blockedChunk = false;
        }
        this.assistantTurn = nextTurn;
        this.blockedTurn = this.isMuted(now);
        this.blockedChunk = false;
        if (!this.blockedTurn && this.pendingSequence > 0 && !this.resultAvailable && now < this.hostSpeechUntil) {
          // Consume one host permit. Let its sentence finish even if startup
          // latency used most of the initial window; never permit a second.
          this.hostTurnUntil = now + 8_000;
          this.hostSpeechUntil = 0;
        }
        return !this.blockedTurn;
      }
      const suppressed = this.isMuted(now);
      if (this.assistantTurn && turn.id !== this.assistantTurn) return !suppressed;
      if (suppressed && typeof turn.transcript === 'string') {
        this.suppressedTranscripts.push(turn.transcript.trim());
        if (this.suppressedTranscripts.length > 32) this.suppressedTranscripts.shift();
      }
      this.assistantTurn = '';
      this.blockedTurn = false;
      this.blockedChunk = false;
      this.hostTurnUntil = 0;
      return !suppressed;
    }
    return true;
  }

  /** Only server-owned metadata can release delegated-task playback. */
  onHostEvent(value: { type: string; [key: string]: unknown }, now = Date.now()): boolean {
    if (value.type === 'speech_result_available' && typeof value.userTurnSeq === 'number'
      && Number.isSafeInteger(value.userTurnSeq) && value.userTurnSeq > 0) {
      this.availableResults.add(value.userTurnSeq);
      while (this.availableResults.size > 64) this.availableResults.delete(this.availableResults.values().next().value!);
    }
    if (value.type === 'executor_started' && typeof value.userTurnSeq === 'number') {
      // A delayed event for an older task cannot reseal a newer conversation.
      if (value.userTurnSeq < this.userSequence) return true;
      this.pendingSequence = value.userTurnSeq;
      this.resultAvailable = this.availableResults.has(this.pendingSequence);
      this.hostSpeechUntil = 0;
      this.hostTurnUntil = 0;
      if (this.assistantTurn) this.blockedTurn = true;
      this.blockedChunk = false;
    }
    if (value.type === 'speech_result_available' || value.type === 'host_speech') {
      if (value.userTurnSeq !== this.pendingSequence || this.pendingSequence === 0) return true;
      if (value.type === 'speech_result_available') this.resultAvailable = true;
      else if (typeof value.durationMs === 'number' && Number.isFinite(value.durationMs)
        && typeof value.emittedAt === 'number' && Number.isFinite(value.emittedAt)) {
        const duration = Math.min(8_000, Math.max(0, value.durationMs));
        // Replaying an expired cue must not reopen the audio output.
        if (value.emittedAt <= this.lastHostCueAt || value.emittedAt + duration <= now) return true;
        this.lastHostCueAt = value.emittedAt;
        this.hostSpeechUntil = Math.min(now + duration, value.emittedAt + duration);
      }
    }
    if ((value.type === 'transcript' || value.type === 'transcript_done') && value.role === 'assistant') {
      if (value.type === 'transcript_done' && typeof value.text === 'string') {
        const index = this.suppressedTranscripts.indexOf(value.text.trim());
        if (index >= 0) {
          this.suppressedTranscripts.splice(index, 1);
          return false;
        }
      }
      return !this.isMuted(now);
    }
    return true;
  }
}
