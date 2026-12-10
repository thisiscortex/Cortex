import { PERSPECTIVE_ID_RE, type PerspectiveManifest } from './types';
import { readPerspective, readPerspectiveReference, readPerspectiveSourceTranscripts, writePerspectiveFile } from './store';

export interface BrainEditorFileDescriptor {
  id: string; name: string; kind: 'markdown' | 'transcript' | 'json'; writable: boolean; bytes: number; sourceId?: string; chars?: number; title?: string;
}
export interface BrainEditorFilePage { id: string; content: string; offset: number; nextOffset: number | null; totalChars: number }
export interface BrainEditorSnapshot { perspective: PerspectiveManifest; files: BrainEditorFileDescriptor[]; sourcesEdited: boolean; file?: BrainEditorFilePage }
export interface BrainEditorReadInput { id: string; revision?: number; fileId?: string; offset?: number; limit?: number }
export interface BrainEditorWriteInput { id: string; revision: number; fileId: string; content: string }
const PAGE_BYTES = 16 * 1024;
function failure(message: string, status = 400): Error { return Object.assign(new Error(message), { status }); }
function validIdentity(id: unknown, revision?: number) {
  if (typeof id !== 'string' || !PERSPECTIVE_ID_RE.test(id)) throw failure('Invalid Brain id.');
  if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1)) throw failure('Invalid Brain revision.');
}
function validText(text: string) {
  for (let index = 0; index < text.length; index++) {
    const value = text.charCodeAt(index);
    if (value >= 0xd800 && value <= 0xdbff) {
      const next = text.charCodeAt(++index);
      if (!(next >= 0xdc00 && next <= 0xdfff)) throw failure('Editor text contains an incomplete Unicode character.');
    } else if (value >= 0xdc00 && value <= 0xdfff) throw failure('Editor text contains an incomplete Unicode character.');
  }
}

export function readBrainEditor(input: BrainEditorReadInput): BrainEditorSnapshot {
  validIdentity(input.id, input.revision);
  const stored = readPerspective(input.id, input.revision);
  if (!stored) throw failure('Brain not found.', 404);
  const latest = readPerspective(input.id);
  if (!latest) throw failure('Brain not found.', 404);
  const writable = !stored.manifest.builtIn && stored.manifest.revision === latest.manifest.revision;
  const texts = new Map<string, string>();
  const files: BrainEditorFileDescriptor[] = [];
  function add(id: string, name: string, kind: BrainEditorFileDescriptor['kind'], content: string, canWrite: boolean, sourceId?: string, title?: string) {
    texts.set(id, content);
    files.push({ id, name: name.slice(0, 100), kind, writable: canWrite, bytes: Buffer.byteLength(content), chars: content.length, ...(sourceId ? { sourceId } : {}), ...(title ? { title: title.slice(0, 120) } : {}) });
  }
  add('perspective.md', 'perspective.md', 'markdown', stored.markdown, writable);
  add('manifest.json', 'manifest.json', 'json', JSON.stringify(stored.manifest, null, 2), false);
  add('sources.json', 'sources.json', 'json', JSON.stringify(stored.sources, null, 2), false);
  if (stored.manifest.builtIn) {
    const reference = readPerspectiveReference(input.id);
    if (reference === null) throw failure('Default Brain reference is unavailable.', 404);
    add('reference.md', 'reference.md', 'markdown', reference, false);
  } else {
    const sources = readPerspectiveSourceTranscripts(input.id, stored.manifest.revision);
    sources.forEach((source, index) => add(`transcript:${index}`, stored.sources[index].transcriptFile.split('/').at(-1)!, 'transcript', source.transcript, writable, source.id, source.title));
  }
  const snapshot: BrainEditorSnapshot = { perspective: stored.manifest, files, sourcesEdited: stored.manifest.sourcesEdited === true };
  const offset = input.offset ?? 0, limit = input.limit ?? PAGE_BYTES;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > PAGE_BYTES) throw failure('Invalid editor page.');
  if (input.fileId === undefined) {
    if (input.offset !== undefined || input.limit !== undefined) throw failure('fileId is required for editor paging.');
    return snapshot;
  }
  const content = texts.get(input.fileId);
  if (content === undefined) throw failure('Unknown Brain editor file.');
  if (offset > content.length || (offset > 0 && offset < content.length && /[\uDC00-\uDFFF]/.test(content[offset]) && /[\uD800-\uDBFF]/.test(content[offset - 1]))) throw failure('Editor offset splits a Unicode character or exceeds the file.');
  const envelope = { ...snapshot, file: { id: input.fileId, content: '', offset, nextOffset: content.length, totalChars: content.length } };
  const serializedBudget = 127 * 1024 - Buffer.byteLength(JSON.stringify(envelope));
  if (serializedBudget < 1) throw failure('Brain editor metadata exceeds the response budget.', 413);
  let end = offset, bytes = 0, serializedBytes = 0;
  for (const character of content.slice(offset)) {
    const width = Buffer.byteLength(character);
    const encoded = Buffer.byteLength(JSON.stringify(character)) - 2;
    if (bytes + width > limit || serializedBytes + encoded > serializedBudget) break;
    bytes += width; serializedBytes += encoded; end += character.length;
  }
  if (end === offset && offset !== content.length) throw failure('Editor page limit is too small for the next Unicode character.');
  snapshot.file = { id: input.fileId, content: content.slice(offset, end), offset, nextOffset: end < content.length ? end : null, totalChars: content.length };
  return snapshot;
}

export function writeBrainEditor(input: BrainEditorWriteInput, options: { isActive?: () => boolean } = {}): BrainEditorSnapshot {
  validIdentity(input.id, input.revision);
  if (input.revision === undefined || typeof input.content !== 'string' || typeof input.fileId !== 'string') throw failure('revision, fileId and text content are required.');
  if (input.fileId !== 'perspective.md' && !/^transcript:(0|[1-9]\d*)$/.test(input.fileId)) throw failure('This editor file is read-only or unavailable.');
  validText(input.content);
  const perspective = writePerspectiveFile(input.id, input.revision, input.fileId, input.content, options);
  return readBrainEditor({ id: input.id, revision: perspective.revision });
}
