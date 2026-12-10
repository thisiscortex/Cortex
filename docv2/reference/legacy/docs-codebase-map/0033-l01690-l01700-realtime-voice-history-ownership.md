### Realtime voice history ownership

- `lib/voice/history-{types,store,service,merge}.ts`: text DTO, private storage,
  protected routing and provenance-safe timeline/context projection.
- `app/api/voice/history/route.ts`: exact-session bounded history reads.
- `components/voice-history/{useSavedVoiceHistory,VoiceHistoryNotice,VoiceAvatar}.tsx`
  (hook is `.ts`) and `voice-avatar.module.css`: request fencing, notices and
  localized speaker badges. `VoiceTurnBubbles.tsx` and chat `MessageRow.tsx`
  reuse the badge for live/restored/provider-matched speech.
- `scripts/voice-tests/history-navigation{,-fixture}.ts` (fixture is `.tsx`):
  navigation, delayed response, lock and renderer-remount acceptance.
