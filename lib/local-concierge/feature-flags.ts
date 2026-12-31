/**
 * Concierge automation remains opt-in while native call/audio compatibility is
 * unproven. Flags are intentionally split: enabling discovery/MCP never
 * enables assisted or unattended dialing.
 */
export interface LocalConciergeFeatureFlags {
  enabled: boolean;
  /**
   * The small owner-bound renderer surface is independently opt-in. Enabling
   * discovery or MCP must not make a campaign control visible in the normal
   * chat UI.
   */
  ui: boolean;
  /**
   * Direct-number calls are materially broader than public-business
   * discovery. Keep them separately opt-in so enabling the review UI or
   * Places search can never make a user-provided personal number available.
   */
  directCall: boolean;
  placesSearch: boolean;
  mcp: boolean;
  assistedDial: boolean;
  /**
   * macOS-only, user-confirmed `tel:` handoff. This is deliberately separate
   * from the generic assisted-dial gate: it opens the system Phone/Continuity
   * confirmation surface but never controls or observes a call.
   */
  macosContinuityHandoff: boolean;
  /** Windows Phone Link one-way, user-confirmed tel: handoff. */
  windowsPhoneLinkHandoff: boolean;
  automaticDial: boolean;
  /** macOS Phone accessibility controller. This remains stricter than the
   * generic automatic-dial flag and is independently gated in development. */
  phoneAutomation: boolean;
  /** Windows Phone Link UI Automation controller. */
  windowsPhoneAutomation: boolean;
  businessCallRealtime: boolean;
  /**
   * macOS-only inbound receptionist experiment. This is deliberately stricter
   * than outbound Realtime: it can answer an unsolicited personal call, so it
   * needs its own explicit root-level opt-in in addition to Phone automation
   * and the isolated call-media gate.
   */
  inboundCallAssistant: boolean;
  /**
   * Unsigned, local-macOS-only four-device PCM route used for physical
   * development verification. Production must use the signed artifact and
   * receipt path instead; this flag is ignored outside development.
   */
  developmentCallAudio: boolean;
  /**
   * Windows-only development contract for the four exact WASAPI endpoints.
   * It is separate from the macOS BlackHole/Cortex development gate so a
   * Windows experiment can never alter the macOS path.
   */
  windowsCallAudio: boolean;
  /**
   * Accept real remote speech on the exact active call as evidence that the
   * call connected, when the macOS Phone accessibility tree never exposed the
   * two live-call signals the native monitor requires.
   *
   * This is deliberately development-only and separately opt-in: it trades the
   * strict native connection proof for a live media proof, so ringback or hold
   * music misclassified as speech could open the first automated disclosure a
   * moment early. Without it, a Phone build whose AX tree omits those signals
   * can never unmute the model at all.
   */
  speechImpliedConnection: boolean;
  /**
   * Production eligibility is only the outer policy gate. The adapter remains
   * unavailable unless the signed-resource/CoreAudio doctor independently
   * validates the installed Cortex artifact and all four endpoints.
   */
  productionCallAudio: boolean;
  unattendedCampaign: boolean;
}

function enabled(name: string, env: NodeJS.ProcessEnv): boolean {
  return env[name] === '1';
}

export function localConciergeFeatureFlags(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): LocalConciergeFeatureFlags {
  const root = enabled('CORTEX_LOCAL_CONCIERGE_ENABLED', env);
  const windowsCallAudio = root
    && platform === 'win32'
    && env.NODE_ENV !== 'production'
    && enabled('CORTEX_LOCAL_CONCIERGE_UI', env)
    && enabled('CORTEX_LOCAL_CONCIERGE_DIRECT_CALL', env)
    && enabled('CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL', env)
    && enabled('CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME', env)
    && enabled('CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF', env)
    && enabled('CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO', env);
  return {
    enabled: root,
    ui: root && enabled('CORTEX_LOCAL_CONCIERGE_UI', env),
    directCall: root && enabled('CORTEX_LOCAL_CONCIERGE_DIRECT_CALL', env),
    placesSearch: root && enabled('CORTEX_LOCAL_CONCIERGE_PLACES_SEARCH', env),
    mcp: root && enabled('CORTEX_LOCAL_CONCIERGE_MCP', env),
    assistedDial: root && enabled('CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL', env),
    macosContinuityHandoff: root
      && platform === 'darwin'
      && enabled('CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL', env)
      && enabled('CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF', env),
    windowsPhoneLinkHandoff: root
      && platform === 'win32'
      && enabled('CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL', env)
      && enabled('CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF', env),
    automaticDial: root && enabled('CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL', env),
    phoneAutomation: root
      && platform === 'darwin'
      && enabled('CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL', env)
      && enabled('CORTEX_LOCAL_CONCIERGE_PHONE_AUTOMATION', env),
    windowsPhoneAutomation: root
      && platform === 'win32'
      && enabled('CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL', env)
      && enabled('CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_AUTOMATION', env),
    businessCallRealtime: root && enabled('CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME', env),
    inboundCallAssistant: root
      && platform === 'darwin'
      && enabled('CORTEX_LOCAL_CONCIERGE_UI', env)
      && enabled('CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL', env)
      && enabled('CORTEX_LOCAL_CONCIERGE_PHONE_AUTOMATION', env)
      && enabled('CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME', env)
      && enabled('CORTEX_LOCAL_CONCIERGE_INBOUND_CALL_ASSISTANT', env),
    developmentCallAudio: root
      && (
        // macOS releases use this route too (owner decision, 2026-12-31): no
        // signed Cortex driver exists, so without it a release cannot speak.
        (platform === 'darwin'
          && enabled('CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME', env)
          && enabled('CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO', env))
        || windowsCallAudio
      ),
    windowsCallAudio,
    speechImpliedConnection: root
      && platform === 'darwin'
      && enabled('CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME', env)
      && enabled('CORTEX_LOCAL_CONCIERGE_DEV_SPEECH_IMPLIES_CONNECTION', env),
    productionCallAudio: root
      && platform === 'darwin'
      && env.NODE_ENV === 'production'
      && enabled('CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME', env),
    unattendedCampaign: root && enabled('CORTEX_LOCAL_CONCIERGE_UNATTENDED', env),
  };
}

export function requireLocalConciergeFlag(
  flag: keyof Omit<LocalConciergeFeatureFlags, 'enabled'>,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const flags = localConciergeFeatureFlags(env);
  if (!flags[flag]) {
    throw Object.assign(new Error('Local Concierge is not enabled for this operation on this machine.'), {
      code: 'local_concierge_feature_disabled',
    });
  }
}
