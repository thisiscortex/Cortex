import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-settings-'));
process.env.CORTEX_PROJECT_DIR = stateRoot;

try {
  // Import only after the isolated state root is installed: lib/paths resolves
  // SESSION_SETTINGS_FILE at module evaluation time.
  const {
    adoptSessionSettings,
    adoptScopedSessionSettings,
    appendPerspectiveSelection,
    deleteScopedSessionSettings,
    deleteSessionSettingsForIdentity,
    deleteSessionSettings,
    getScopedSessionSettings,
    getSessionSettings,
    initializeSessionForkChildSettings,
    materializeScopedSessionPermissionMode,
    materializeSessionPermissionMode,
    scopedSessionSettingsKey,
    setSessionSettings,
    setScopedSessionSettings,
    SessionSettingsScopeError,
  } = await import('../lib/session-settings');
  const { loadSettings, saveSettings } = await import('../lib/settings');
  const { CORTEX_REALTIME_PERSONALITY_PROMPT } = await import('../lib/voice/persona');
  const { realtimeVoiceNameForSettings } = await import('../lib/voice/voice-profile');
  const settingsFile = path.join(stateRoot, 'session-settings.json');

  const firstPerspective = { id: 'battlecry', revision: 1 };
  const secondPerspective = { id: 'brain-alex-hormozi', revision: 1 };
  let perspectiveTimeline = appendPerspectiveSelection([], firstPerspective, 100);
  perspectiveTimeline = appendPerspectiveSelection(perspectiveTimeline, firstPerspective, 200);
  perspectiveTimeline = appendPerspectiveSelection(perspectiveTimeline, null, 300);
  perspectiveTimeline = appendPerspectiveSelection(perspectiveTimeline, secondPerspective, 400);
  assert.deepEqual(perspectiveTimeline, [
    { selectedAt: 100, ref: firstPerspective },
    { selectedAt: 300, ref: null },
    { selectedAt: 400, ref: secondPerspective },
  ], 'the avatar timeline must collapse consecutive repeats without losing changes');
  for (let index = 0; index < 110; index += 1) {
    perspectiveTimeline = appendPerspectiveSelection(
      perspectiveTimeline,
      index % 2 === 0 ? firstPerspective : secondPerspective,
      500 + index,
    );
  }
  assert.equal(perspectiveTimeline.length, 100, 'the avatar timeline must remain bounded');

  const codexChild = { provider: 'codex' as const, providerHomeKey: 'codex-home', sessionId: 'same-session-id' };
  const claudeChild = { provider: 'claude' as const, providerHomeKey: 'claude-home', sessionId: 'same-session-id' };
  setSessionSettings('same-session-id', { capforge: true, permissionMode: 'full' });
  assert.equal(getScopedSessionSettings(codexChild).capforge, true,
    'an unambiguous scoped child may read one legacy row during migration');
  initializeSessionForkChildSettings(codexChild, { permissionMode: 'default', capforge: false, voiceFilter: 'cinematic' });
  assert.deepEqual(getScopedSessionSettings(codexChild).capforge, false,
    'fork child initialization must start from new-session defaults, not the legacy parent row');
  assert.equal(materializeScopedSessionPermissionMode(codexChild, 'full').permissionMode, 'default',
    'an explicit fork-child permission mode must outrank a later global default');
  assert.equal(getSessionSettings('same-session-id').capforge, true,
    'fork child initialization must leave the legacy parent row unchanged');
  setScopedSessionSettings(claudeChild, { permissionMode: 'full', ponytailMode: 'full' });
  setScopedSessionSettings(codexChild, { perspectiveRef: secondPerspective, perspectiveTimeline });
  assert.deepEqual(getScopedSessionSettings(codexChild).perspectiveTimeline, perspectiveTimeline,
    'the scoped session row must persist the turn-avatar timeline with its active Perspective');
  assert.equal(getScopedSessionSettings(claudeChild).ponytailMode, 'full');
  assert.equal(getScopedSessionSettings(codexChild).ponytailMode, 'off',
    'same provider session ID in another provider/home must not share scoped settings');
  assert.notEqual(scopedSessionSettingsKey(codexChild), scopedSessionSettingsKey(claudeChild));
  assert.throws(
    () => getScopedSessionSettings({ provider: 'meta', providerHomeKey: 'meta-home', sessionId: 'same-session-id' }),
    (error) => error instanceof SessionSettingsScopeError && error.code === 'legacy_ambiguous',
  );
  deleteScopedSessionSettings(claudeChild);
  deleteScopedSessionSettings(codexChild);
  assert.equal(getScopedSessionSettings(claudeChild).capforge, true,
    'removing the only conflicting scope restores the unambiguous legacy fallback');

  const approvalDraft = { provider: 'codex' as const, providerHomeKey: 'codex-home', sessionId: 'fork-draft-settings' };
  const approvalChild = { provider: 'codex' as const, providerHomeKey: 'codex-home', sessionId: 'canonical-collision' };
  const otherProviderChild = { provider: 'claude' as const, providerHomeKey: 'claude-home', sessionId: 'canonical-collision' };
  setSessionSettings('canonical-collision', { capforge: true, permissionMode: 'full' });
  setScopedSessionSettings(otherProviderChild, { ponytailMode: 'full' });
  setScopedSessionSettings(approvalDraft, {
    permissionMode: 'default',
    ponytailMode: 'lite',
    voicePersona: 'jarvis',
  });
  setScopedSessionSettings(approvalDraft, { permissionMode: 'approve-all' });
  const adoptedChild = adoptScopedSessionSettings(approvalDraft, approvalChild, {
    permissionMode: 'full',
    ponytailMode: 'off',
    voicePersona: 'cortex',
  });
  assert.equal(adoptedChild.permissionMode, 'approve-all',
    'an approval made during the draft turn must outrank the original new-session default');
  assert.equal(adoptedChild.ponytailMode, 'lite');
  assert.equal(adoptedChild.voicePersona, 'jarvis');
  assert.equal(getSessionSettings('canonical-collision').capforge, true,
    'scoped draft adoption must not overwrite a same-ID legacy row');
  assert.equal(getScopedSessionSettings(otherProviderChild).ponytailMode, 'full');
  deleteSessionSettingsForIdentity(approvalChild);
  assert.equal(getSessionSettings('canonical-collision').capforge, true,
    'deleting one identity must retain an ambiguous legacy row');
  assert.equal(getScopedSessionSettings(otherProviderChild).ponytailMode, 'full',
    'deleting one identity must retain another provider/home row');
  deleteSessionSettingsForIdentity(otherProviderChild);
  assert.equal(getSessionSettings('canonical-collision').capforge, false,
    'the compatible legacy row may be removed once no other scoped identity remains');

  assert.equal(getSessionSettings('session-a').voiceFilter, 'cinematic');
  assert.equal(getSessionSettings('session-a').voicePersona, 'cortex');
  assert.equal(getSessionSettings('session-a').permissionMode, 'default');
  assert.equal(getSessionSettings('session-a').ponytailMode, 'off');
  assert.equal(getSessionSettings('session-a').chromeDevToolsTarget, 'isolated');
  assert.equal(getSessionSettings('session-a').rea, false);
  assert.equal(loadSettings().cortexVoicePrompt, null);
  assert.equal(loadSettings().defaultRealtimeVoicePersona, 'cortex');
  saveSettings({ ...loadSettings(), defaultRealtimeVoicePersona: 'jarvis' });
  assert.equal(loadSettings().defaultRealtimeVoicePersona, 'jarvis');
  saveSettings({ ...loadSettings(), cortexVoicePrompt: 'Call the user Captain and stay upbeat.' });
  assert.equal(loadSettings().cortexVoicePrompt, 'Call the user Captain and stay upbeat.');
  saveSettings({ ...loadSettings(), cortexVoicePrompt: CORTEX_REALTIME_PERSONALITY_PROMPT });
  assert.equal(loadSettings().cortexVoicePrompt, null, 'the built-in Cortex prompt must persist as the compact default');
  assert.equal(realtimeVoiceNameForSettings(''), null,
    'a fresh-draft Auto selection must remain Auto after canonical-id migration');
  assert.equal(realtimeVoiceNameForSettings(' cove '), 'cove',
    'an explicit fresh-draft voice must survive canonical-id migration');
  const { setComputerControlPreference } = await import('../lib/computer-control-preference');
  setComputerControlPreference(true);
  const optedOut = setSessionSettings('session-a', {
    permissionMode: 'approve-all',
    ponytailMode: 'full',
    computerControl: true,
    rea: true,
    chromeDevToolsTarget: 'cortex',
    voiceMode: 'codex-realtime',
    voiceFilter: 'off',
    voicePersona: 'jarvis',
  });
  assert.equal('_voiceFilterVersion' in optedOut, false,
    'the persisted migration marker must not leak through the public settings object');
  assert.deepEqual(
    {
      computerControl: getSessionSettings('session-a').computerControl,
      rea: getSessionSettings('session-a').rea,
      voiceMode: getSessionSettings('session-a').voiceMode,
      voiceFilter: getSessionSettings('session-a').voiceFilter,
      voicePersona: getSessionSettings('session-a').voicePersona,
      permissionMode: getSessionSettings('session-a').permissionMode,
      ponytailMode: getSessionSettings('session-a').ponytailMode,
      chromeDevToolsTarget: getSessionSettings('session-a').chromeDevToolsTarget,
    },
    { computerControl: true, rea: true, voiceMode: 'codex-realtime', voiceFilter: 'off', voicePersona: 'jarvis', permissionMode: 'approve-all', ponytailMode: 'full', chromeDevToolsTarget: 'cortex' },
  );
  let persisted = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Record<string, Record<string, unknown>>;
  assert.equal(persisted['session-a']?._voiceFilterVersion, 1);
  assert.equal(persisted['session-a']?.voiceFilter, 'off');

  // A session with an explicitly persisted mode must resolve from the
  // signature-aware cache. Session GET cannot parse this entire file on every
  // warm conditional request just to learn that the row is already explicit.
  let settingsReadCount = 0;
  const originalReadFileSync = fs.readFileSync;
  (fs as typeof fs & { readFileSync: typeof fs.readFileSync }).readFileSync = ((filePath: fs.PathOrFileDescriptor, ...args: any[]) => {
    if (filePath === settingsFile) settingsReadCount += 1;
    return originalReadFileSync(filePath, ...args);
  }) as typeof fs.readFileSync;
  try {
    assert.equal(materializeSessionPermissionMode('session-a', 'full').permissionMode, 'approve-all');
  } finally {
    (fs as typeof fs & { readFileSync: typeof fs.readFileSync }).readFileSync = originalReadFileSync;
  }
  assert.equal(settingsReadCount, 0, 'an explicit warm session mode must not parse session-settings.json again');

  const legacyPermissionReplacement = `${settingsFile}.legacy-permission.tmp`;
  fs.writeFileSync(legacyPermissionReplacement, JSON.stringify({
    'legacy-permission': { computerControl: true, updatedAt: new Date().toISOString() },
  }));
  fs.renameSync(legacyPermissionReplacement, settingsFile);
  assert.equal(materializeSessionPermissionMode('legacy-permission', 'full').permissionMode, 'full',
    'a legacy row without an explicit mode must materialize the current default once');
  settingsReadCount = 0;
  (fs as typeof fs & { readFileSync: typeof fs.readFileSync }).readFileSync = ((filePath: fs.PathOrFileDescriptor, ...args: any[]) => {
    if (filePath === settingsFile) settingsReadCount += 1;
    return originalReadFileSync(filePath, ...args);
  }) as typeof fs.readFileSync;
  try {
    assert.equal(materializeSessionPermissionMode('legacy-permission', 'default').permissionMode, 'full');
  } finally {
    (fs as typeof fs & { readFileSync: typeof fs.readFileSync }).readFileSync = originalReadFileSync;
  }
  assert.equal(settingsReadCount, 0, 'a materialized legacy row must become a warm explicit row');

  setSessionSettings('explicit-default', { permissionMode: 'default', computerControl: true });
  persisted = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Record<string, Record<string, unknown>>;
  assert.equal(persisted['explicit-default']?.permissionMode, 'default',
    'an explicit default is distinct from a legacy row without a permission mode');
  assert.equal(materializeSessionPermissionMode('explicit-default', 'full').permissionMode, 'default',
    'an explicit default must not adopt a later global default');

  const unrelatedLegacyReplacement = `${settingsFile}.unrelated-legacy.tmp`;
  fs.writeFileSync(unrelatedLegacyReplacement, JSON.stringify({
    'legacy-unrelated': { computerControl: false, updatedAt: new Date().toISOString() },
  }));
  fs.renameSync(unrelatedLegacyReplacement, settingsFile);
  getSessionSettings('legacy-unrelated');
  setSessionSettings('legacy-unrelated', { computerControl: true });
  persisted = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Record<string, Record<string, unknown>>;
  assert.equal('permissionMode' in (persisted['legacy-unrelated'] || {}), false,
    'an unrelated settings write must not convert a legacy row into an explicit permission row');
  assert.equal(materializeSessionPermissionMode('legacy-unrelated', 'full').permissionMode, 'full');

  // Simulate another Next route bundle/process replacing the shared settings
  // file after this module has populated its cache. The next read must observe
  // the new inode rather than serving the old voice/tool flags indefinitely.
  const replacement = `${settingsFile}.external.tmp`;
  fs.writeFileSync(replacement, JSON.stringify({
    'session-a': {
      computerControl: false,
      obsidian: true,
      rea: true,
      voiceNarration: 'normal',
      voiceMode: 'stt-tts',
      voiceName: null,
      voiceFilter: 'off',
      voicePersona: 'warm',
      updatedAt: new Date().toISOString(),
    },
  }));
  fs.renameSync(replacement, settingsFile);

  const refreshed = getSessionSettings('session-a');
  assert.equal(refreshed.computerControl, true, 'a stored row cannot override the app-wide Computer control choice');
  assert.equal(getSessionSettings('never-seen').computerControl, true, 'a new session starts with the app-wide choice');
  assert.equal(refreshed.obsidian, true);
  assert.equal(refreshed.rea, true);
  assert.equal(refreshed.voiceMode, 'stt-tts');
  assert.equal(refreshed.voiceFilter, 'cinematic',
    'an unmarked legacy row must migrate even when its old value was off');
  assert.equal('_voiceFilterVersion' in refreshed, false);
  assert.equal(refreshed.voicePersona, 'cortex', 'legacy warm persona must migrate to Cortex');
  assert.equal(refreshed.ponytailMode, 'off', 'legacy rows must keep native Ponytail disabled');
  assert.equal(refreshed.chromeDevToolsTarget, 'isolated', 'legacy rows must retain isolated Chrome as the safe target');

  persisted = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Record<string, Record<string, unknown>>;
  assert.equal(persisted['session-a']?._voiceFilterVersion, 1,
    'reading a legacy row must persist the migration marker');
  assert.equal(persisted['session-a']?.voiceFilter, 'cinematic');

  setSessionSettings('session-a', { voiceFilter: 'off' });
  assert.equal(getSessionSettings('session-a').voiceFilter, 'off',
    'an explicit opt-out after migration must remain off');
  persisted = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Record<string, Record<string, unknown>>;
  assert.equal(persisted['session-a']?._voiceFilterVersion, 1);
  assert.equal(persisted['session-a']?.voiceFilter, 'off');

  const optOutReplacement = `${settingsFile}.opt-out.tmp`;
  fs.writeFileSync(optOutReplacement, JSON.stringify(persisted));
  fs.renameSync(optOutReplacement, settingsFile);
  assert.equal(getSessionSettings('session-a').voiceFilter, 'off',
    'a marked opt-out must remain off after a disk reload');

  setSessionSettings('draft-session', { permissionMode: 'full', ponytailMode: 'lite', rea: true, chromeDevToolsTarget: 'cortex' });
  assert.equal(adoptSessionSettings('draft-session', 'canonical-session').permissionMode, 'full');
  assert.equal(getSessionSettings('canonical-session').ponytailMode, 'lite');
  assert.equal(getSessionSettings('canonical-session').chromeDevToolsTarget, 'cortex');
  assert.equal(getSessionSettings('canonical-session').rea, true);
  persisted = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Record<string, Record<string, unknown>>;
  assert.equal(persisted['draft-session'], undefined, 'draft settings must be removed after canonical adoption');
  assert.equal(persisted['canonical-session']?.permissionMode, 'full');
  assert.equal(persisted['canonical-session']?.ponytailMode, 'lite');
  deleteSessionSettings('canonical-session');
  assert.equal(getSessionSettings('canonical-session').permissionMode, 'default');
  console.log('PASS: session settings preserve Ponytail opt-in, migrate the cinematic default once, hide markers, and invalidate caches');
} finally {
  fs.rmSync(stateRoot, { recursive: true, force: true });
}
