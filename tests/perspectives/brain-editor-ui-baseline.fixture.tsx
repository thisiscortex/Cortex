import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PerspectiveManager } from '../../components/perspectives/PerspectiveManager';
import { NativeViewOcclusionProvider } from '../../components/NativeViewOcclusion';
import type { PerspectiveSummary, YoutubeChannelScan } from '../../lib/perspectives/types';

type Details = Record<string, unknown>;
interface CaseResult { id: string; status: 'pass' | 'fail' | 'todo'; details: Details; error?: string; expected?: unknown; actual?: unknown }
interface BaselineReport { schemaVersion: 1; suite: 'brain-editor-ui-baseline'; subject: 'mounted PerspectiveManager'; cases: CaseResult[]; summary: { pass: number; fail: number; todo: number } }
declare global { interface Window { __runBrainEditorUiBaseline: () => Promise<BaselineReport> } }
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const noNetwork = async () => { throw new Error('Brain Editor fixture must not make external requests.'); };
window.fetch = noNetwork;
const metadataPolls = new Map<number, () => void>();
let metadataTimerId = -1;
const nativeSetInterval = window.setInterval.bind(window), nativeClearInterval = window.clearInterval.bind(window);
window.setInterval = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
  if (delay === 3000 && typeof callback === 'function') { const id = metadataTimerId--; metadataPolls.set(id, () => callback(...args)); return id; }
  return nativeSetInterval(callback, delay, ...args);
}) as typeof window.setInterval;
window.clearInterval = id => { if (typeof id === 'number' && metadataPolls.delete(id)) return; nativeClearInterval(id); };
async function pollEditor() { await act(async () => { for (const callback of [...metadataPolls.values()]) callback(); }); }


const defaultId = 'brain-editor-default', customId = 'brain-editor-custom';
const defaultName = 'Baseline Default Brain', customName = 'Baseline Custom Brain';
function profile(id: string, name: string, builtIn = false): PerspectiveSummary {
  return { schemaVersion: 1, id, name, summary: 'Deterministic Brain UI baseline', revision: 1,
    createdAt: '2026-11-16T00:00:00.000Z', updatedAt: '2026-11-16T00:00:00.000Z', sourceCount: builtIn ? 0 : 1,
    categories: ['thinkers'], domains: ['Baseline reasoning'], principles: [], calibration: { question: 'Why?', expectedAnswerPoints: [] }, ...(builtIn ? { builtIn: true } : {}) };
}
function channel(): YoutubeChannelScan {
  return { channelId: 'UC-editor-baseline', channelName: 'Editor Baseline Channel', channelUrl: 'https://www.youtube.com/@editor-baseline/videos', channelAvatarUrl: null,
    videos: Array.from({ length: 12 }, (_, index) => ({ id: `fixture${String(index).padStart(4, '0')}`, title: `Editor baseline video ${index + 1}`, durationLabel: '8:00', publishedLabel: null, thumbnailUrl: null })) };
}
interface EditorFixtureOptions { conflict?: boolean; pageSize?: number; manySources?: boolean }
function editorBackend(options: EditorFixtureOptions = {}) {
  const reads: Array<{ id: string; fileId: string; offset: number }> = [], writes: Record<string, unknown>[] = [], clones: Record<string, unknown>[] = [], metadata: Record<string, unknown>[] = [];
  const original = '# Baseline reasoning\n\nSource-grounded file content. '.repeat(8);
  const records = new Map<string, { perspective: PerspectiveSummary; contents: Map<string, string>; sourcesEdited: boolean }>();
  function create(id: string, name: string, builtIn: boolean) {
    const contents = new Map([['perspective.md', original]]);
    if (builtIn) contents.set('reference.md', '# Default reference\n\nRead-only evidence.');
    else for (let index = 0; index < (options.manySources ? 25 : 1); index++) contents.set(`transcript:${index}`, options.manySources ? 'x'.repeat(50000) : 'Baseline transcript evidence. '.repeat(20));
    records.set(id, { perspective: profile(id, name, builtIn), contents, sourcesEdited: false });
  }
  create(defaultId, defaultName, true); create(customId, customName, false);
  function snapshot(record: NonNullable<ReturnType<typeof records.get>>) {
    const files = [...record.contents].map(([id, content]) => ({ id, name: id.startsWith('transcript:') ? `transcripts/${String(Number(id.split(':')[1]) + 1).padStart(2, '0')}-source.txt` : id,
      kind: id.startsWith('transcript:') ? 'transcript' : 'markdown', writable: !record.perspective.builtIn, bytes: new TextEncoder().encode(content).byteLength,
      ...(id.startsWith('transcript:') ? { sourceId: `source-${Number(id.split(':')[1]) + 1}`, chars: content.length } : {}) }));
    for (const id of ['manifest.json', 'sources.json']) files.push({ id, name: id, kind: 'json', writable: false, bytes: new TextEncoder().encode(id === 'manifest.json' ? JSON.stringify(record.perspective) : '[]').byteLength });
    return { perspective: { ...record.perspective }, files, sourcesEdited: record.sourcesEdited };
  }
  const request: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input), 'http://fixture');
    const match = url.pathname.match(/^\/api\/perspectives\/([^/]+)\/editor$/);
    if (!match) return noNetwork();
    const id = decodeURIComponent(match[1]), record = records.get(id);
    if (!record) return Response.json({ error: 'Fixture Brain not found.' }, { status: 404 });
    if (init.method === 'PUT' || init.method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      if (body.revision !== record.perspective.revision) return Response.json({ error: 'Brain revision changed. Reload before saving.' }, { status: 409 });
      if (init.method === 'PUT') {
        if (options.conflict) { record.perspective.revision++; record.contents.set('perspective.md', '# External edit'); return Response.json({ error: 'Brain revision changed. Reload before saving.' }, { status: 409 }); }
        if (record.perspective.builtIn || !record.contents.has(body.fileId)) return Response.json({ error: 'Read only.' }, { status: 409 });
        writes.push({ id, ...body }); record.contents.set(body.fileId, body.content); record.perspective.revision++; record.sourcesEdited ||= body.fileId.startsWith('transcript:');
        return Response.json(snapshot(record));
      }
      if (body.action === 'clone') {
        clones.push({ id, ...body }); const cloneId = 'brain-editor-clone'; create(cloneId, `${record.perspective.name} copy`, false); return Response.json({ perspective: records.get(cloneId)!.perspective });
      }
      if (body.action === 'metadata') { metadata.push({ id, ...body }); record.perspective = { ...record.perspective, name: body.name, revision: record.perspective.revision + 1 }; return Response.json({ perspective: record.perspective }); }
      return Response.json({ error: 'Unknown fixture action.' }, { status: 400 });
    }
    if (url.searchParams.has('revision') && Number(url.searchParams.get('revision')) !== record.perspective.revision) return Response.json({ error: 'Brain revision changed.' }, { status: 409 });
    const result = snapshot(record), fileId = url.searchParams.get('fileId');
    if (!fileId) return Response.json(result);
    const text = record.contents.get(fileId) ?? (fileId === 'manifest.json' ? JSON.stringify(record.perspective) : fileId === 'sources.json' ? '[]' : null);
    if (text === null) return Response.json({ error: 'File not found.' }, { status: 404 });
    const offset = Number(url.searchParams.get('offset') || 0), length = Math.min(options.pageSize || 16384, Number(url.searchParams.get('limit') || 16384));
    const end = Math.min(offset + length, text.length); reads.push({ id, fileId, offset });
    return Response.json({ ...result, file: { id: fileId, content: text.slice(offset, end), offset, nextOffset: end < text.length ? end : null, totalChars: text.length } });
  };
  return { request, reads, writes, clones, metadata, original, records };
}
class CheckFailure extends Error { constructor(message: string, readonly details: Details) { super(message); } }
function check(condition: unknown, message: string, details: Details = {}): asserts condition { if (!condition) throw new CheckFailure(message, details); }
function findButton(name: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(element => element.getAttribute('aria-label') === name || element.textContent?.trim() === name || element.querySelector('strong')?.textContent?.trim() === name);
}
function button(name: string): HTMLButtonElement { const element = findButton(name); check(element, `Missing button: ${name}`); return element; }
function avatarInput(name: string): HTMLInputElement {
  const element = document.querySelector<HTMLLabelElement>(`label[aria-label="Change avatar for ${name}"]`)?.querySelector<HTMLInputElement>('input[type="file"]');
  check(element, `Missing avatar file control for ${name}`); return element;
}
function field(label: string): HTMLInputElement {
  const element = [...document.querySelectorAll('label')].find(node => node.querySelector('span')?.textContent?.trim().startsWith(label))?.querySelector('input');
  check(element, `Missing field: ${label}`); return element;
}
function category(): HTMLSelectElement { const element = document.querySelector('select'); check(element, 'Missing category selector.'); return element; }
async function click(element: HTMLElement) { await act(async () => { element.click(); }); }
async function enter(element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
async function chooseFile(element: HTMLInputElement, file: File) {
  await act(async () => { const transfer = new DataTransfer(); transfer.items.add(file); element.files = transfer.files; element.dispatchEvent(new Event('change', { bubbles: true })); });
}
function imageFile(type = 'image/png', size = 8) { return new File([new Uint8Array(size).fill(1)], 'baseline-avatar.png', { type }); }
interface FixtureOptions { saving?: boolean; loading?: boolean; stateError?: string; avatarError?: boolean; avatarPending?: boolean; deleteApproved?: boolean; activeCustom?: boolean; sourceVideo?: boolean; editor?: EditorFixtureOptions }
let root: Root | null = null;
async function mount(options: FixtureOptions = {}) {
  if (root) await act(async () => { root!.unmount(); });
  const container = document.getElementById('root'); check(container, 'Fixture root missing.'); root = createRoot(container);
  const backend = options.editor ? editorBackend(options.editor) : null;
  window.fetch = backend?.request || noNetwork;
  const rebuilds: Array<{ id: string; revision: number; sourceIds: string[] }> = [];
  const avatars: Array<{ id: string; file: File }> = [], pins: string[] = [], selected: Array<string | null> = [], deleted: string[] = [], scans: string[] = [], resolves: string[] = [], builds: Record<string, unknown>[] = [], confirms: string[] = [];
  let release: (() => void) | undefined;
  const pendingAvatar = options.avatarPending ? new Promise<void>(resolve => { release = resolve; }) : null;
  window.confirm = message => { confirms.push(String(message)); return options.deleteApproved !== false; };
  await act(async () => {
    root!.render(<NativeViewOcclusionProvider><PerspectiveManager
      active={options.activeCustom ? profile(customId, customName) : null}
      perspectives={[profile(defaultId, defaultName, true), profile(customId, customName)]}
      libraryView="list" pinnedIds={[]} saving={!!options.saving} loading={!!options.loading} stateError={options.stateError || null}
      onBuild={async input => { builds.push(JSON.parse(JSON.stringify(input))); return { jobId: 'editor-baseline-job', requestId: 'editor-baseline-request', source: 'ui', kind: 'build', status: 'queued', phase: 'queued', createdAt: 0, updatedAt: 0 }; }}
      onScanYoutube={async url => { scans.push(url); return channel(); }}
      onResolveYoutube={options.sourceVideo ? async url => { resolves.push(url); return { kind: 'video', videoUrl: 'https://www.youtube.com/watch?v=editvideo01', video: { id: 'editvideo01', title: 'Editor baseline seed video', durationLabel: '5:00', publishedLabel: null, thumbnailUrl: null }, channelId: channel().channelId, channelName: channel().channelName, channelUrl: channel().channelUrl, channelAvatarUrl: null }; } : undefined}
      onUpdateAvatar={async (id, file) => { avatars.push({ id, file }); if (pendingAvatar) await pendingAvatar; if (options.avatarError) throw new Error('Fixture avatar update failed.'); }}
      onTogglePin={async id => { pins.push(id); }} onSelect={async value => { selected.push(value?.id || null); }}
      onEditorChanged={async () => {}} onEditorRebuild={async (id, revision, sourceIds) => { rebuilds.push({ id, revision, sourceIds }); return { jobId: 'editor-rebuild', requestId: 'editor-rebuild-request', source: 'ui', kind: 'build', status: 'queued', phase: 'queued', createdAt: 0, updatedAt: 0 }; }}
      onDelete={async id => { deleted.push(id); }} onClose={() => {}} onReorderPinned={() => {}} onViewChange={() => {}}
    /></NativeViewOcclusionProvider>);
  });
  return { backend, rebuilds, avatars, pins, selected, deleted, scans, resolves, builds, confirms, releaseAvatar: async () => { await act(async () => { release?.(); }); } };
}

function fileText(): HTMLTextAreaElement { const element = document.querySelector<HTMLTextAreaElement>('[aria-label="Brain file contents"] textarea'); check(element, 'Editor file buffer missing.'); return element; }
async function waitFor(condition: () => boolean) {
  for (let count = 0; count < 100 && !condition(); count++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  check(condition(), 'Timed out waiting for editor state.');
}

window.__runBrainEditorUiBaseline = async () => {
  const results: CaseResult[] = [];
  async function run(id: string, test: () => Promise<Details>) {
    try { results.push({ id, status: 'pass', details: await test() }); }
    catch (error) { results.push({ id, status: 'fail', error: error instanceof Error ? error.message : String(error), ...(error instanceof CheckFailure ? { expected: error.details.expected, actual: error.details.actual } : {}), details: { message: error instanceof Error ? error.message : String(error), ...(error instanceof CheckFailure ? error.details : { stack: error instanceof Error ? error.stack : undefined }) } }); }
    finally { if (root) { await act(async () => { root!.unmount(); }); root = null; } }
  }
  await run('brain_editor.ui.current_avatar_controls', async () => {
    await mount(); const defaults = avatarInput(defaultName), custom = avatarInput(customName);
    check(defaults.accept === 'image/jpeg,image/png,image/webp' && custom.accept === defaults.accept, 'Default and custom avatar controls share the supported file types.');
    check(!defaults.disabled && !custom.disabled, 'Avatar replacement is available for both profile kinds.');
    return { defaultAvatarEditable: true, customAvatarEditable: true, acceptedTypes: custom.accept };
  });
  await run('brain_editor.ui.default_avatar_file_event', async () => {
    const fixture = await mount(); const input = avatarInput(defaultName); const file = imageFile(); await chooseFile(input, file);
    check(fixture.avatars.length === 1 && fixture.avatars[0].id === defaultId && fixture.avatars[0].file.name === file.name && fixture.avatars[0].file.type === file.type && fixture.avatars[0].file.size === file.size, 'Default avatar event passes exact Brain ID and File to the owner.');
    check([...new Uint8Array(await fixture.avatars[0].file.arrayBuffer())].every(byte => byte === 1), 'Avatar callback retains chosen file bytes.');
    check(input.value === '' && fixture.selected.length === 0 && fixture.deleted.length === 0 && fixture.pins.length === 0, 'Avatar update clears its file field without selecting, deleting or pinning.');
    return { id: fixture.avatars[0].id, file: { name: file.name, type: file.type, size: file.size }, selectionCalls: 0 };
  });
  await run('brain_editor.ui.custom_avatar_file_event', async () => {
    const fixture = await mount(); const file = imageFile('image/webp'); await chooseFile(avatarInput(customName), file);
    check(fixture.avatars.length === 1 && fixture.avatars[0].id === customId && fixture.avatars[0].file.name === file.name && fixture.avatars[0].file.type === file.type && fixture.avatars[0].file.size === file.size, 'Custom avatar event passes the selected File unchanged.');
    return { id: fixture.avatars[0].id, type: file.type, size: file.size };
  });
  await run('brain_editor.ui.avatar_invalid_type_guard', async () => {
    const fixture = await mount(); await chooseFile(avatarInput(customName), imageFile('image/svg+xml'));
    check(fixture.avatars.length === 0 && document.querySelector('[role="alert"]')?.textContent?.includes('JPEG, PNG, or WebP'), 'Unsupported avatar types are rejected before invoking the owner.');
    return { avatarCalls: 0, alertVisible: true };
  });
  await run('brain_editor.ui.avatar_oversize_guard', async () => {
    const fixture = await mount(); await chooseFile(avatarInput(customName), imageFile('image/png', 1024 * 1024 + 1));
    check(fixture.avatars.length === 0 && document.querySelector('[role="alert"]')?.textContent?.includes('1 MB or smaller'), 'Avatar size above one MiB is rejected before owner invocation.');
    return { maximumBytes: 1024 * 1024, attemptedBytes: 1024 * 1024 + 1, avatarCalls: 0 };
  });
  await run('brain_editor.ui.avatar_error_visible', async () => {
    const fixture = await mount({ avatarError: true }); await chooseFile(avatarInput(customName), imageFile());
    check(fixture.avatars.length === 1 && document.querySelector('[role="alert"]')?.textContent?.includes('Fixture avatar update failed.'), 'Avatar owner failure is displayed.');
    check(!avatarInput(defaultName).disabled && !avatarInput(customName).disabled, 'Avatar controls recover after failure.');
    return { alertVisible: true, controlsRecovered: true };
  });
  await run('brain_editor.ui.avatar_pending_state', async () => {
    const fixture = await mount({ avatarPending: true }); await chooseFile(avatarInput(customName), imageFile());
    check(avatarInput(defaultName).disabled && avatarInput(customName).disabled && button('Build Brain').disabled, 'Pending avatar writes disable avatar re-entry and build.');
    await fixture.releaseAvatar(); check(!avatarInput(customName).disabled, 'Avatar control re-enables after the owner settles.');
    return { pendingControlsDisabled: true, controlsRecovered: true };
  });
  await run('brain_editor.ui.delete_default_hidden_custom_visible', async () => {
    await mount(); check(!findButton(`Delete ${defaultName}`) && !!findButton(`Delete ${customName}`), 'Defaults do not expose deletion while custom Brains do.');
    return { defaultDeleteVisible: false, customDeleteVisible: true };
  });
  await run('brain_editor.ui.delete_custom_confirmation', async () => {
    const fixture = await mount(); await click(button(`Delete ${customName}`));
    check(fixture.confirms.length === 1 && fixture.deleted.length === 1 && fixture.deleted[0] === customId, 'Confirmed custom deletion invokes the exact owner once.');
    check(fixture.selected.length === 0 && fixture.pins.length === 0, 'Delete control does not dispatch unrelated UI callbacks.');
    return { deleted: fixture.deleted, confirmations: fixture.confirms.length };
  });
  await run('brain_editor.ui.delete_custom_cancelled', async () => {
    const fixture = await mount({ deleteApproved: false }); await click(button(`Delete ${customName}`));
    check(fixture.confirms.length === 1 && fixture.deleted.length === 0, 'Declining the confirmation prevents custom deletion.');
    return { confirmations: fixture.confirms.length, deleteCalls: 0 };
  });
  await run('brain_editor.ui.saving_disables_mutations', async () => {
    const fixture = await mount({ saving: true });
    check(avatarInput(defaultName).disabled && avatarInput(customName).disabled, 'Saving disables default and custom avatar controls.');
    check(button(customName).disabled && button(`Pin ${customName} to chat`).disabled && button(`Delete ${customName}`).disabled && button('Build Brain').disabled, 'Saving disables select, pin, delete and build controls.');
    await click(button(customName)); await click(button(`Pin ${customName} to chat`)); await click(button(`Delete ${customName}`));
    check(fixture.selected.length === 0 && fixture.pins.length === 0 && fixture.deleted.length === 0, 'Disabled controls never dispatch callbacks.');
    return { avatarsDisabled: true, mutationsDisabled: true, ownerCalls: 0 };
  });
  await run('brain_editor.ui.loading_state_named', async () => {
    await mount({ loading: true });
    check(document.querySelector('[role="status"]')?.textContent?.includes('Loading Brains and session state') && button('Build Brain').disabled, 'Initial loading is named and prevents build.');
    return { loadingVisible: true, buildDisabled: true };
  });
  await run('brain_editor.ui.owner_error_visible', async () => {
    await mount({ stateError: 'Fixture library unavailable.' });
    check(document.querySelector('[role="alert"]')?.textContent?.includes('Fixture library unavailable.'), 'Owner state error is exposed to the manager.');
    return { ownerErrorVisible: true };
  });
  await run('brain_editor.ui.pin_and_selection_separate', async () => {
    const fixture = await mount(); await click(button(`Pin ${customName} to chat`));
    check(fixture.pins[0] === customId && fixture.selected.length === 0, 'Pinning does not implicitly select the Brain.');
    await click(button(customName)); check(fixture.selected[0] === customId && fixture.pins.length === 1, 'Selection has its own exact-ID callback.');
    return { pinCalls: fixture.pins, selected: fixture.selected };
  });
  await run('brain_editor.ui.normal_selection_separate', async () => {
    const fixture = await mount({ activeCustom: true }); await click(button('Normal'));
    check(fixture.selected.length === 1 && fixture.selected[0] === null && fixture.deleted.length === 0 && fixture.pins.length === 0, 'Normal clears selection without deleting or pinning.');
    return { selected: fixture.selected, deleteCalls: 0, pinCalls: 0 };
  });
  await run('brain_editor.ui.existing_manual_build', async () => {
    const fixture = await mount(); await click(button('File or transcript')); await enter(field('Name'), 'Editor baseline manual'); await enter(category(), 'thinkers');
    const transcript = document.querySelector('textarea'); check(transcript, 'Existing manual source input is present.');
    await enter(transcript, 'x'.repeat(199)); check(button('Build Brain').disabled, 'Existing manual minimum stays enforced.');
    const source = 'Evidence-backed manual source. '.repeat(8).trim(); await enter(transcript, source); await click(button('Build Brain'));
    const expected = { kind: 'manual', name: 'Editor baseline manual', categories: ['thinkers'], sources: [{ title: 'Editor baseline manual', transcript: source }] };
    check(JSON.stringify(fixture.builds[0]) === JSON.stringify(expected) && fixture.scans.length === 0, 'Existing manual build payload is unchanged.', { expected, actual: fixture.builds[0] });
    return { payload: fixture.builds[0], youtubeCalls: 0 };
  });
  await run('brain_editor.ui.existing_channel_build', async () => {
    const fixture = await mount(); await enter(field('YouTube'), 'https://www.youtube.com/@editor-baseline'); await click(button('Scan'));
    const checkboxes = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    check(checkboxes.length === 12 && checkboxes.filter(input => input.checked).length === 10, 'Channel discovery retains newest-ten selection.');
    await enter(category(), 'operators'); check(button('Build Brain').disabled, 'Source/category confirmation remains explicit.');
    await click(button('Confirm channel and category')); await click(button('Build Brain'));
    const payload = fixture.builds[0]; check(payload.kind === 'youtube' && payload.channelUrl === channel().channelUrl && JSON.stringify(payload.videoIds) === JSON.stringify(channel().videos.slice(0, 10).map(video => video.id)), 'Existing channel build payload remains unchanged.', { actual: payload });
    return { payload, scanCalls: fixture.scans.length };
  });
  await run('brain_editor.ui.existing_video_build', async () => {
    const fixture = await mount({ sourceVideo: true });
    const videoUrl = 'https://www.youtube.com/watch?v=editvideo01';
    await enter(field('YouTube'), videoUrl); await click(button('Scan')); await enter(category(), 'operators');
    check(fixture.scans.length === 0 && fixture.resolves.length === 1, 'Video input does not implicitly scan the channel.');
    await click(button('Confirm sources and category')); await click(button('Build Brain'));
    const payload = fixture.builds[0];
    check(payload.kind === 'youtube-video' && payload.videoUrl === videoUrl && JSON.stringify(payload.videoIds) === JSON.stringify(['editvideo01']), 'Existing video-only source/build remains intact.', { actual: payload });
    return { payload, channelScans: fixture.scans.length };
  });
  await run('future.brain_editor.ui.editor_entry', async () => {
    const fixture = await mount({ editor: {} }); await click(button(`Open editor for ${customName}`)); await waitFor(() => !!document.querySelector('textarea[aria-label="Contents of perspective.md"]'));
    check(!fileText().readOnly && fixture.selected.length === 0, 'Opening custom editor does not select its Brain.');
    return { editable: true, selectionCalls: 0 };
  });
  await run('future.brain_editor.ui.default_clone_entry', async () => {
    const fixture = await mount({ editor: {} }); await click(button(`View files for ${defaultName}`)); await waitFor(() => !!document.querySelector('textarea[aria-label="Contents of perspective.md"]'));
    check(fileText().readOnly, 'Default compiled guidance is read only.'); await click(button('Clone to edit'));
    await waitFor(() => !!document.querySelector('#brain-editor-title')?.textContent?.includes('copy') && !fileText().readOnly);
    check(fixture.backend!.clones.length === 1 && fixture.selected.length === 0, 'Clone opens an editable copy without selecting it.');
    return { clones: fixture.backend!.clones, selectionCalls: 0, editableCopy: true };
  });
  await run('future.brain_editor.ui.file_browser', async () => {
    await mount({ editor: {} }); await click(button(`Open editor for ${customName}`)); await waitFor(() => !!document.querySelector('textarea'));
    check(['perspective.md', 'manifest.json', 'sources.json', 'transcripts/01-source.txt'].every(name => !!findButton(name)), 'Brain file browser lists actual structured/text files.');
    await click(button('manifest.json')); await waitFor(() => fileText().getAttribute('aria-label') === 'Contents of manifest.json');
    check(fileText().readOnly && !findButton('Save file'), 'JSON metadata is read only.');
    return { files: 4, jsonReadOnly: true };
  });
  await run('future.brain_editor.ui.file_read', async () => {
    const fixture = await mount({ editor: { pageSize: 32 } }); await click(button(`Open editor for ${customName}`)); await waitFor(() => !!document.querySelector('textarea'));
    check(fileText().value === fixture.backend!.original && fixture.backend!.reads.length > 1, 'All selected-file pages are loaded into the bounded buffer.');
    return { pages: fixture.backend!.reads.length, contentCharacters: fileText().value.length };
  });
  await run('future.brain_editor.ui.file_write', async () => {
    const fixture = await mount({ editor: {} }); await click(button(`Open editor for ${customName}`)); await waitFor(() => !!document.querySelector('textarea'));
    const text = '# Saved reasoning\n\nExact trailing newline.\n'; await enter(fileText(), text); await click(button('Save file'));
    await waitFor(() => fixture.backend!.writes.length === 1 && button('Save file').disabled);
    check(fixture.backend!.writes[0].content === text && fixture.backend!.writes[0].revision === 1 && fixture.selected.length === 0, 'Explicit file save keeps content exact and does not select Brain.');
    return { writes: fixture.backend!.writes, selectionCalls: 0 };
  });
  await run('future.brain_editor.ui.dirty_close_guard', async () => {
    const fixture = await mount({ editor: {} }); await click(button(`Open editor for ${customName}`)); await waitFor(() => !!document.querySelector('textarea'));
    await enter(fileText(), '# Unsaved draft'); const unload = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(unload); check(unload.defaultPrevented, 'Dirty buffer guards window reload.');
    await click(button('manifest.json')); check(!!document.querySelector('[aria-label="Unsaved Brain file changes"]'), 'File navigation asks how to handle dirty data.');
    await click(button('Stay')); check(fileText().value === '# Unsaved draft', 'Stay keeps the draft.');
    await click(button('manifest.json')); await click(button('Discard changes')); await waitFor(() => fileText().getAttribute('aria-label') === 'Contents of manifest.json');
    check(fixture.backend!.writes.length === 0, 'Discard does not write.'); await click(button('perspective.md')); await waitFor(() => !fileText().readOnly);
    await enter(fileText(), '# Save before closing'); await click(button('Close Brain editor')); await click(button('Save file and continue'));
    await waitFor(() => !!document.querySelector('#perspective-manager-title'));
    check(Number(fixture.backend!.writes.length) === 1 && fixture.selected.length === 0, 'Save-and-close writes once and returns to Manager.');
    return { reloadGuard: true, stayPreservesText: true, discardWrites: 0, saveAndCloseWrites: 1 };
  });
  await run('future.brain_editor.ui.revision_conflict', async () => {
    const fixture = await mount({ editor: { conflict: true } }); await click(button(`Open editor for ${customName}`)); await waitFor(() => !!document.querySelector('textarea'));
    await enter(fileText(), '# My conflicted draft'); await click(button('Save file'));
    await waitFor(() => !!findButton('Reload latest version'));
    check(fileText().value === '# My conflicted draft' && fixture.backend!.writes.length === 0, 'Conflict never replaces or loses the draft.');
    await click(button('Reload latest version')); await click(button('Stay')); check(fileText().value === '# My conflicted draft', 'Conflict reload also respects the dirty guard.');
    return { staleWriteRefused: true, draftPreserved: true };
  });
  await run('future.brain_editor.ui.rebuild', async () => {
    const fixture = await mount({ editor: { manySources: true } }); await click(button(`Open editor for ${customName}`)); await waitFor(() => !!document.querySelector('textarea'));
    await click(button('Rebuild from sources')); const boxes = [...document.querySelectorAll<HTMLInputElement>('[aria-label="Rebuild Brain from sources"] input[type="checkbox"]')];
    check(boxes.length === 25 && boxes.every(box => !box.checked) && button('Start rebuild').disabled, 'Large cloned corpora require explicit source selection.');
    for (let index = 0; index < 4; index++) await click(boxes[index]); check(button('Start rebuild').disabled, 'Aggregate above 180,000 characters cannot rebuild.');
    for (let index = 4; index < 20; index++) await click(boxes[index]); check(boxes[20].disabled, 'Source twenty-one is blocked.');
    await click(button('Clear selection')); for (let index = 0; index < 3; index++) await click(boxes[index]); await click(button('Start rebuild'));
    check(fixture.rebuilds.length === 1 && fixture.rebuilds[0].sourceIds.length === 3 && fixture.selected.length === 0, 'Rebuild uses explicit IDs and never selects the result.');
    return { selected: fixture.rebuilds[0].sourceIds, characters: 150000, selectionCalls: 0 };
  });
  await run('brain_editor.ui.transcript_save_note', async () => {
    const fixture = await mount({ editor: {} }); await click(button(`Open editor for ${customName}`)); await waitFor(() => !!document.querySelector('textarea'));
    await click(button('transcripts/01-source.txt')); await waitFor(() => fileText().getAttribute('aria-label') === 'Contents of transcripts/01-source.txt');
    await enter(fileText(), 'Changed transcript evidence. '.repeat(20)); await click(button('Save file'));
    await waitFor(() => document.body.textContent?.includes('Rebuild to regenerate reasoning') || false);
    check(fixture.backend!.writes[0].fileId === 'transcript:0' && fixture.selected.length === 0, 'Transcript edits show the rebuild note without changing session selection.');
    return { sourcesEdited: true, selectionCalls: 0 };
  });
  await run('brain_editor.ui.safe_markdown_preview', async () => {
    await mount({ editor: {} }); await click(button(`Open editor for ${customName}`)); await waitFor(() => !!document.querySelector('textarea'));
    await enter(fileText(), '# Preview heading\n\n<script>window.__brainEditorUnsafe=true</script>'); await click(button('Preview Markdown'));
    check(document.querySelector('[aria-label="Markdown preview"] h1')?.textContent === 'Preview heading', 'Preview reuses real Markdown rendering.');
    check(!document.querySelector('[aria-label="Markdown preview"] script') && !(window as Window & { __brainEditorUnsafe?: boolean }).__brainEditorUnsafe, 'Raw script HTML cannot execute in preview.');
    return { markdownRendered: true, rawScriptExecuted: false };
  });
  await run('brain_editor.ui.rename_metadata', async () => {
    const fixture = await mount({ editor: {} }); await click(button(`Open editor for ${customName}`)); await waitFor(() => !!document.querySelector('textarea'));
    await click(button('Rename')); const input = document.querySelector<HTMLInputElement>('input[aria-label="Brain name"]'); check(input, 'Rename input is present.');
    await enter(input, 'Renamed Brain'); await click(button('Save name')); await waitFor(() => document.querySelector('#brain-editor-title')?.textContent === 'Renamed Brain');
    check(fixture.backend!.metadata.length === 1 && fixture.selected.length === 0, 'Rename saves metadata through its action without selecting the Brain.');
    return { metadata: fixture.backend!.metadata, selectionCalls: 0 };
  });
  await run('brain_editor.ui.clean_external_revision_refresh', async () => {
    const fixture = await mount({ editor: {} }); await click(button(`Open editor for ${customName}`)); await waitFor(() => !!document.querySelector('textarea'));
    const pages = fixture.backend!.reads.length; await pollEditor(); check(fixture.backend!.reads.length === pages, 'Unchanged metadata polling does not refetch file content.');
    const record = fixture.backend!.records.get(customId)!; record.perspective.revision++; record.contents.set('perspective.md', '# External clean refresh');
    await pollEditor(); await waitFor(() => fileText().value === '# External clean refresh');
    return { metadataOnlyWhenUnchanged: true, cleanRevisionRefreshed: true };
  });
  await run('brain_editor.ui.dirty_external_revision_keeps_draft', async () => {
    const fixture = await mount({ editor: {} }); await click(button(`Open editor for ${customName}`)); await waitFor(() => !!document.querySelector('textarea'));
    await enter(fileText(), '# Keep local draft'); const record = fixture.backend!.records.get(customId)!; record.perspective.revision++; record.contents.set('perspective.md', '# External replacement');
    await pollEditor(); check(fileText().value === '# Keep local draft', 'Polling never overwrites a dirty buffer.');
    await click(button('Save file')); await waitFor(() => !!findButton('Reload latest version'));
    check(fileText().value === '# Keep local draft' && fixture.backend!.writes.length === 0, 'Stale save is refused with local draft intact.');
    return { draftKept: true, staleSaveRefused: true };
  });
  return { schemaVersion: 1, suite: 'brain-editor-ui-baseline', subject: 'mounted PerspectiveManager', cases: results,
    summary: { pass: results.filter(item => item.status === 'pass').length, fail: results.filter(item => item.status === 'fail').length, todo: results.filter(item => item.status === 'todo').length } };
};
