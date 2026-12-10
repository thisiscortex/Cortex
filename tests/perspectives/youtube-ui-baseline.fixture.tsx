import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PerspectiveManager } from '../../components/perspectives/PerspectiveManager';
import { NativeViewOcclusionProvider } from '../../components/NativeViewOcclusion';
import type { YoutubeChannelScan, YoutubeSourceResolution } from '../../lib/perspectives/types';

type Details = Record<string, unknown>;
interface CaseResult { id: string; status: 'pass' | 'fail' | 'todo'; details: Details; error?: string; expected?: unknown; actual?: unknown }
interface BaselineReport {
  schemaVersion: 1;
  suite: 'youtube-ui-baseline';
  subject: 'mounted PerspectiveManager';
  cases: CaseResult[];
  summary: { pass: number; fail: number; todo: number };
}
declare global {
  interface Window { __runYoutubeUiBaseline: () => Promise<BaselineReport> }
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.fetch = async () => { throw new Error('Baseline fixture must not make network requests.'); };

const channelUrl = 'https://www.youtube.com/@baseline/videos';
function scanFixture(): YoutubeChannelScan {
  return {
    channelId: 'UC-baseline', channelName: 'Baseline Channel', channelUrl, channelAvatarUrl: null,
    videos: Array.from({ length: 30 }, (_, index) => ({
      id: `fixture${String(index).padStart(4, '0')}`, title: `Baseline video ${index + 1}`,
      durationLabel: '10:00', publishedLabel: '1 day ago', thumbnailUrl: null,
    })),
  };
}
const videoUrl = 'https://www.youtube.com/watch?v=seedvideo01';
function videoFixture(): Extract<YoutubeSourceResolution, { kind: 'video' }> {
  return { kind: 'video', videoUrl,
    video: { id: 'seedvideo01', title: 'Original seed video', durationLabel: '12:00', publishedLabel: null, thumbnailUrl: null },
    channelId: 'UC-baseline', channelName: 'Baseline Channel', channelUrl, channelAvatarUrl: null };
}
class CheckFailure extends Error {
  constructor(message: string, readonly details: Details) { super(message); }
}
function check(condition: unknown, message: string, details: Details = {}): asserts condition {
  if (!condition) throw new CheckFailure(message, details);
}
function button(name: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find(element => element.getAttribute('aria-label') === name || element.textContent?.trim() === name || element.querySelector('strong')?.textContent?.trim() === name);
  check(found, `Button not found: ${name}`);
  return found;
}
function labelledInput(label: string): HTMLInputElement {
  const found = [...document.querySelectorAll<HTMLLabelElement>('label')]
    .find(element => element.querySelector('span')?.textContent?.trim().startsWith(label))?.querySelector('input');
  check(found, `Input not found: ${label}`);
  return found;
}
function category(): HTMLSelectElement {
  const found = document.querySelector('select');
  check(found, 'Category selector not found.');
  return found;
}
function videos(): HTMLInputElement[] {
  return [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
}
function checkedVideos(): HTMLInputElement[] { return videos().filter(input => input.checked); }
async function click(element: HTMLElement) { await act(async () => { element.click(); }); }
async function enter(element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
interface FixtureOptions { saving?: boolean; loading?: boolean; scanMode?: 'success' | 'error' | 'pending'; buildError?: boolean; sourceKind?: 'video' | 'channel'; resolveMode?: 'success' | 'error' | 'pending' }
let root: Root | null = null;
async function mount(options: FixtureOptions = {}) {
  if (root) await act(async () => { root!.unmount(); });
  const container = document.getElementById('root');
  check(container, 'Fixture root is missing.');
  root = createRoot(container);
  const scans: string[] = [], resolves: string[] = [], builds: Record<string, unknown>[] = [];
  const resolveSignals: AbortSignal[] = [], scanSignals: AbortSignal[] = [];
  let releaseScan: (() => void) | undefined, releaseResolve: (() => void) | undefined;
  const pendingResolve = options.resolveMode === 'pending' ? new Promise<void>(resolve => { releaseResolve = resolve; }) : null;
  const pendingScan = options.scanMode === 'pending' ? new Promise<void>(resolve => { releaseScan = resolve; }) : null;
  await act(async () => {
    root!.render(<NativeViewOcclusionProvider><PerspectiveManager
      active={null} perspectives={[]} libraryView="list" pinnedIds={[]}
      saving={!!options.saving} loading={!!options.loading} stateError={null}
      onBuild={async input => {
        builds.push(JSON.parse(JSON.stringify(input)));
        if (options.buildError) throw new Error('Fixture build unavailable.');
        return { jobId: 'baseline-job', requestId: 'baseline-request', source: 'ui', kind: 'build', status: 'queued', phase: 'queued', createdAt: 0, updatedAt: 0 };
      }}
      onResolveYoutube={options.sourceKind ? async (value, signal) => {
        resolves.push(value); if (signal) resolveSignals.push(signal);
        if (pendingResolve) await pendingResolve;
        if (options.resolveMode === 'error') throw new Error('Fixture video unavailable.');
        return options.sourceKind === 'channel' ? { kind: 'channel', scan: scanFixture() } : videoFixture();
      } : undefined}
      onScanYoutube={async (value, signal) => {
        scans.push(value); if (signal) scanSignals.push(signal);
        if (pendingScan) await pendingScan;
        if (options.scanMode === 'error') throw new Error('Fixture channel unavailable.');
        return scanFixture();
      }}
      onClose={() => {}} onDelete={async () => {}} onSelect={async () => {}}
      onReorderPinned={() => {}} onTogglePin={async () => {}}
      onUpdateAvatar={async () => {}} onViewChange={() => {}}
    /></NativeViewOcclusionProvider>);
  });
  return { scans, resolves, builds, resolveSignals, scanSignals, releaseScan: async () => { await act(async () => { releaseScan?.(); }); }, releaseResolve: async () => { await act(async () => { releaseResolve?.(); }); } };
}
async function scanChannel() {
  await enter(labelledInput('YouTube'), 'https://www.youtube.com/@baseline');
  await click(button('Scan'));
}
async function confirm(categoryId = 'operators') {
  await enter(category(), categoryId);
  const confirmation = [...document.querySelectorAll<HTMLButtonElement>('button')].find(element => ['Confirm channel and category', 'Confirm sources and category'].includes(element.getAttribute('aria-label') || ''));
  check(confirmation, 'Source/category confirmation is present.');
  await click(confirmation);
}

window.__runYoutubeUiBaseline = async () => {
  const results: CaseResult[] = [];
  async function run(id: string, test: () => Promise<Details>) {
    try { results.push({ id, status: 'pass', details: await test() }); }
    catch (error) {
      results.push({ id, status: 'fail', error: error instanceof Error ? error.message : String(error),
        ...(error instanceof CheckFailure ? { expected: error.details.expected, actual: error.details.actual } : {}), details: {
        message: error instanceof Error ? error.message : String(error),
        ...(error instanceof CheckFailure ? error.details : {}),
      } });
    } finally {
      if (root) { await act(async () => { root!.unmount(); }); root = null; }
    }
  }
  await run('youtube.ui.initial_channel_controls', async () => {
    await mount();
    check(labelledInput('YouTube').value === '', 'Channel URL starts empty.');
    check(button('Scan').disabled && button('Build Brain').disabled, 'Empty source cannot scan or build.');
    return { sourceLabel: 'YouTube link', scanDisabled: true, buildDisabled: true };
  });
  await run('youtube.ui.channel_scan_defaults', async () => {
    const fixture = await mount(); await scanChannel();
    check(videos().length === 30, 'All 30 channel candidates are displayed.', { expected: 30, actual: videos().length });
    check(checkedVideos().length === 10, 'Newest ten videos are initially selected.', { expected: 10, actual: checkedVideos().length });
    check(videos().every((input, index) => input.checked === (index < 10)), 'Selected rows correspond to first ten scan candidates.');
    check(category().value === '' && button('Confirm channel and category').disabled && button('Build Brain').disabled, 'Category and confirmation are explicit gates.');
    return { candidates: videos().length, initiallySelected: checkedVideos().length, scanRequests: fixture.scans };
  });
  await run('youtube.ui.category_confirmation_gate', async () => {
    await mount(); await scanChannel(); await enter(category(), 'operators');
    check(!button('Confirm channel and category').disabled && button('Build Brain').disabled, 'Category alone does not authorize build.');
    await click(button('Confirm channel and category'));
    check(!button('Build Brain').disabled, 'Explicit confirmation enables build.');
    return { category: 'operators', buildBeforeConfirmation: false, buildAfterConfirmation: true };
  });
  await run('youtube.ui.video_edit_revokes_confirmation', async () => {
    await mount(); await scanChannel(); await confirm(); await click(videos()[0]);
    check(button('Build Brain').disabled && !button('Confirm channel and category').disabled, 'Video edits revoke previous confirmation.');
    return { selected: checkedVideos().length, buildDisabled: true };
  });
  await run('youtube.ui.category_edit_revokes_confirmation', async () => {
    await mount(); await scanChannel(); await confirm(); await enter(category(), 'thinkers');
    check(button('Build Brain').disabled && !button('Confirm channel and category').disabled, 'Category edits revoke previous confirmation.');
    return { category: category().value, buildDisabled: true };
  });
  await run('youtube.ui.url_edit_discards_scan', async () => {
    await mount(); await scanChannel(); await confirm();
    await enter(labelledInput('YouTube'), 'https://www.youtube.com/@another');
    check(videos().length === 0 && button('Build Brain').disabled, 'Changing the source URL removes stale candidates and build eligibility.');
    return { candidates: 0, buildDisabled: true };
  });
  await run('youtube.ui.custom_name_survives_scan', async () => {
    await mount(); await enter(labelledInput('Name'), 'My custom Brain'); await scanChannel();
    check(labelledInput('Name').value === 'My custom Brain', 'Scanning must preserve a custom name.');
    return { name: labelledInput('Name').value };
  });
  await run('youtube.ui.outgoing_channel_build', async () => {
    const fixture = await mount(); await enter(labelledInput('Name'), 'Baseline Brain'); await scanChannel(); await confirm(); await click(button('Build Brain'));
    check(fixture.builds.length === 1, 'One confirmed click sends one build.', { expected: 1, actual: fixture.builds.length });
    const payload = fixture.builds[0];
    check(payload.kind === 'youtube' && payload.channelUrl === channelUrl, 'Build uses the canonical scanned channel.', { payload });
    check(JSON.stringify(payload.categories) === JSON.stringify(['operators']), 'Selected category is sent.', { actual: payload.categories });
    check(JSON.stringify(payload.videoIds) === JSON.stringify(scanFixture().videos.slice(0, 10).map(video => video.id)), 'Only selected video IDs are sent.', { actual: payload.videoIds });
    return { payload };
  });
  await run('youtube.ui.scan_error_visible', async () => {
    const fixture = await mount({ scanMode: 'error' }); await scanChannel();
    check(document.querySelector('[role="alert"]')?.textContent?.includes('Fixture channel unavailable.'), 'Scan failure is exposed as an alert.');
    check(button('Build Brain').disabled && !button('Scan').disabled, 'Failed scan cannot build and may be retried.');
    return { scanRequests: fixture.scans.length, buildDisabled: true, retryEnabled: true };
  });
  await run('youtube.ui.scan_pending_state', async () => {
    const fixture = await mount({ scanMode: 'pending' }); await scanChannel();
    check(button('Scan').disabled && button('Build Brain').disabled && videos().length === 0, 'Pending scan prevents duplicate scan and premature build.');
    await fixture.releaseScan();
    check(videos().length === 30 && !button('Scan').disabled, 'Scan completion restores controls.');
    return { pendingScanDisabled: true, candidatesAfterResolve: videos().length };
  });
  await run('youtube.ui.saving_state', async () => {
    await mount({ saving: true });
    check(button('Normal').disabled && button('Build Brain').disabled && button('Categories').disabled, 'Saving disables session/library mutations and build.');
    return { sessionMutationDisabled: true, libraryMutationDisabled: true, buildDisabled: true };
  });
  await run('youtube.ui.loading_state', async () => {
    await mount({ loading: true });
    check(document.querySelector('[role="status"]')?.textContent?.includes('Loading Brains and session state'), 'Initial loading is named.');
    check(button('Build Brain').disabled, 'Build stays disabled until initial loading finishes.');
    return { loadingNamed: true, buildDisabled: true };
  });
  await run('youtube.ui.zero_selection_guard', async () => {
    await mount(); await scanChannel();
    for (const input of [...checkedVideos()]) await click(input);
    await enter(category(), 'operators');
    check(button('Confirm channel and category').disabled && button('Build Brain').disabled, 'No-source selection cannot confirm or build.');
    return { selected: checkedVideos().length, buildDisabled: true };
  });
  await run('youtube.ui.selection_cap20', async () => {
    await mount(); await scanChannel();
    for (let index = 10; index <= 20; index++) await click(videos()[index]);
    await confirm();
    const actualSelected = checkedVideos().length;
    const buildDisabled = button('Build Brain').disabled;
    check(actualSelected <= 20 || buildDisabled, 'UI must prevent building from more than 20 videos.', {
      expected: { maximumSelectedForBuild: 20, buildDisabledAboveMaximum: true },
      actual: { selected: actualSelected, buildDisabled },
    });
    return { maximum: 20, selected: actualSelected, buildDisabled };
  });
  await run('youtube.ui.build_error_visible', async () => {
    const fixture = await mount({ buildError: true }); await scanChannel(); await confirm(); await click(button('Build Brain'));
    check(document.querySelector('[role="alert"]')?.textContent?.includes('Fixture build unavailable.'), 'Build callback failure is exposed.');
    check(fixture.builds.length === 1 && !button('Build Brain').disabled, 'Failed start restores the confirmed build control.');
    return { requests: fixture.builds.length, retryEnabled: true };
  });
  await run('youtube.ui.manual_200_gate', async () => {
    await mount(); await click(button('File or transcript'));
    const transcript = document.querySelector<HTMLTextAreaElement>('textarea[aria-describedby="brain-transcript-requirement"]');
    check(transcript, 'Manual transcript field is present.');
    await enter(transcript, 'x'.repeat(199));
    check(button('Build Brain').disabled, '199 characters do not enable manual build.', { expected: { minimum: 200 }, actual: { characters: 199, buildDisabled: button('Build Brain').disabled } });
    await enter(transcript, 'x'.repeat(200));
    check(button('Build Brain').disabled, 'A complete transcript still requires an explicit category.');
    await enter(category(), 'operators');
    check(!button('Build Brain').disabled, '200 characters plus category enable manual build.');
    await enter(transcript, 'x'.repeat(199));
    check(button('Build Brain').disabled, 'Reducing the transcript below 200 disables build again.');
    return { minimum: 200, belowMinimumDisabled: true, categoryRequired: true, atMinimumEnabled: true };
  });
  await run('youtube.ui.manual_build_payload', async () => {
    const fixture = await mount(); await click(button('File or transcript'));
    const name = 'Baseline Manual Brain', source = 'Evidence grounded manual transcript. '.repeat(8).trim();
    await enter(labelledInput('Name'), name); await enter(category(), 'thinkers');
    const transcript = document.querySelector<HTMLTextAreaElement>('textarea[aria-describedby="brain-transcript-requirement"]');
    check(transcript, 'Manual transcript field is present.'); await enter(transcript, source);
    await click(button('Build Brain'));
    check(fixture.builds.length === 1 && fixture.scans.length === 0, 'Manual build never calls the YouTube scan callback.');
    const payload = fixture.builds[0];
    const expected = { kind: 'manual', name, categories: ['thinkers'], sources: [{ title: name, transcript: source }] };
    check(JSON.stringify(payload) === JSON.stringify(expected), 'Manual payload remains independent of the YouTube branch.', { expected, actual: payload });
    return { payload, scanRequests: fixture.scans.length };
  });
  await run('future.youtube.ui.video_only_default', async () => {
    const fixture = await mount({ sourceKind: 'video' });
    await enter(labelledInput('YouTube'), videoUrl); await click(button('Scan'));
    check(fixture.resolves.length === 1 && fixture.scans.length === 0, 'Resolving a video does not scan its channel.');
    check(checkedVideos().length === 1 && checkedVideos()[0].disabled, 'The original video is the only selected source and is pinned.');
    await confirm(); await click(button('Build Brain'));
    const payload = fixture.builds[0];
    check(payload?.kind === 'youtube-video' && payload.videoUrl === videoUrl && JSON.stringify(payload.videoIds) === JSON.stringify(['seedvideo01']), 'Video-only build carries the new kind and exact seed.', { actual: payload });
    check(!('channelUrl' in payload), 'Video-origin payload never uses the legacy channel kind.');
    return { payload, channelScans: fixture.scans.length };
  });
  await run('future.youtube.ui.expand_channel_only_on_request', async () => {
    const fixture = await mount({ sourceKind: 'video' });
    await enter(labelledInput('YouTube'), videoUrl); await click(button('Scan'));
    check(fixture.scans.length === 0, 'Channel browsing is opt-in.');
    await click(button('Choose more from this channel'));
    check(Number(fixture.scans.length) === 1 && fixture.scans[0] === channelUrl, 'The explicit action scans only the resolved channel.', { actual: fixture.scans });
    return { channelScansBeforeRequest: 0, channelScansAfterRequest: fixture.scans.length };
  });
  await run('future.youtube.ui.seed_video_retained_outside_latest30', async () => {
    const fixture = await mount({ sourceKind: 'video' });
    check(scanFixture().videos.every(video => video.id !== 'seedvideo01'), 'Fixture seed is outside the latest thirty.');
    await enter(labelledInput('YouTube'), videoUrl); await click(button('Scan')); await click(button('Choose more from this channel'));
    check(videos().length === 31 && videos()[0].checked && videos()[0].disabled, 'Original source stays pinned above channel candidates.');
    await click(videos()[1]); await confirm(); await click(button('Build Brain'));
    check(JSON.stringify(fixture.builds[0]?.videoIds) === JSON.stringify(['seedvideo01', 'fixture0000']), 'Build retains seed plus only the explicitly checked extra.', { actual: fixture.builds[0] });
    return { seedOutsideLatest30: true, displayedSources: videos().length, videoIds: fixture.builds[0].videoIds };
  });
  await run('future.youtube.ui.video_expansion_no_auto_select10', async () => {
    const fixture = await mount({ sourceKind: 'video' });
    await enter(labelledInput('YouTube'), videoUrl); await click(button('Scan')); await click(button('Choose more from this channel'));
    check(checkedVideos().length === 1 && fixture.scans.length === 1, 'Discovering channel candidates does not silently select ten videos.', { expected: 1, actual: checkedVideos().length });
    return { selectedAfterExpansion: checkedVideos().length, channelCandidates: videos().length - 1 };
  });
  await run('youtube.ui.unified_channel_preserves_legacy_payload', async () => {
    const fixture = await mount({ sourceKind: 'channel' }); await scanChannel(); await confirm(); await click(button('Build Brain'));
    check(checkedVideos().length === 10 && fixture.builds[0]?.kind === 'youtube' && fixture.builds[0]?.channelUrl === channelUrl, 'Unified resolution retains channel defaults and legacy payload.', { actual: fixture.builds[0] });
    return { selected: checkedVideos().length, payload: fixture.builds[0] };
  });
  await run('youtube.ui.video_name_and_scope_confirmation', async () => {
    await mount({ sourceKind: 'video' }); await enter(labelledInput('Name'), 'Custom video Brain');
    await enter(labelledInput('YouTube'), videoUrl); await click(button('Scan')); await confirm();
    check(!button('Build Brain').disabled, 'Confirmed video can build.');
    await click(button('Choose more from this channel'));
    check(button('Build Brain').disabled && labelledInput('Name').value === 'Custom video Brain', 'Scope change revokes confirmation without overwriting edited name.');
    await confirm(); await click(videos()[1]);
    check(button('Build Brain').disabled, 'Additional source edits revoke confirmation.');
    await click(button('Use only this video'));
    check(checkedVideos().length === 1 && button('Build Brain').disabled, 'Returning to one source clears extras and requires confirmation again.');
    return { name: labelledInput('Name').value, selected: checkedVideos().length };
  });
  await run('youtube.ui.channel_failure_keeps_single_video', async () => {
    const fixture = await mount({ sourceKind: 'video', scanMode: 'error' });
    await enter(labelledInput('YouTube'), videoUrl); await click(button('Scan')); await click(button('Choose more from this channel'));
    check(document.querySelector('[role="alert"]')?.textContent?.includes('You can still use only this video.'), 'Channel failure explains the single-video fallback.');
    check(checkedVideos().length === 1, 'Channel failure never removes the pasted source.');
    await click(button('Use only this video')); await confirm(); await click(button('Build Brain'));
    check(fixture.builds[0]?.kind === 'youtube-video' && JSON.stringify(fixture.builds[0]?.videoIds) === JSON.stringify(['seedvideo01']), 'Single-video build remains usable after channel failure.');
    return { payload: fixture.builds[0], failedChannelScans: fixture.scans.length };
  });
  await run('youtube.ui.stale_video_resolution_ignored', async () => {
    const fixture = await mount({ sourceKind: 'video', resolveMode: 'pending' });
    await enter(labelledInput('YouTube'), videoUrl); await click(button('Scan'));
    await enter(labelledInput('YouTube'), 'https://www.youtube.com/watch?v=othervideo1'); await fixture.releaseResolve();
    check(videos().length === 0 && button('Build Brain').disabled && fixture.resolveSignals[0]?.aborted, 'An older video response cannot replace the edited source.');
    return { staleSignalAborted: true, selected: checkedVideos().length };
  });
  await run('youtube.ui.stale_channel_expansion_ignored', async () => {
    const fixture = await mount({ sourceKind: 'video', scanMode: 'pending' });
    await enter(labelledInput('YouTube'), videoUrl); await click(button('Scan')); await click(button('Choose more from this channel'));
    await enter(labelledInput('YouTube'), 'https://www.youtube.com/@another'); await fixture.releaseScan();
    check(videos().length === 0 && button('Build Brain').disabled && fixture.scanSignals[0]?.aborted, 'An older expansion cannot restore candidates after the URL changes.');
    return { staleSignalAborted: true, candidates: videos().length };
  });
  await run('youtube.ui.video_resolution_error_visible', async () => {
    const fixture = await mount({ sourceKind: 'video', resolveMode: 'error' });
    await enter(labelledInput('YouTube'), videoUrl); await click(button('Scan'));
    check(document.querySelector('[role="alert"]')?.textContent?.includes('Fixture video unavailable.'), 'Unavailable/private video errors are visible.');
    check(button('Build Brain').disabled && !button('Scan').disabled && fixture.scans.length === 0, 'Failed video resolution neither builds nor scans its channel.');
    return { buildDisabled: true, channelScans: fixture.scans.length };
  });
  return { schemaVersion: 1, suite: 'youtube-ui-baseline', subject: 'mounted PerspectiveManager', cases: results,
    summary: { pass: results.filter(result => result.status === 'pass').length, fail: results.filter(result => result.status === 'fail').length, todo: results.filter(result => result.status === 'todo').length } };
};
