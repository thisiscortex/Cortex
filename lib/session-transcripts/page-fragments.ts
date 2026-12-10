export interface SessionTranscriptFragment {
  readonly offsetBytes: number;
  readonly totalBytes: number;
  readonly text: string;
}

export interface SessionTranscriptPageFieldFragment extends SessionTranscriptFragment {
  readonly fragmentId: string;
  readonly itemId: string;
  readonly field: 'text' | 'thinking' | 'tool_input' | 'image_url';
  /** The tool/image array position when a field has more than one value. */
  readonly fieldIndex?: number;
}

/**
 * UTF-8 width of one code point. Unpaired surrogates are not encodable, and
 * runtimes disagree on what width to report for them, so those defer to
 * `Buffer.byteLength` on that single unit exactly as the previous
 * code-point-at-a-time implementation did. They are vanishingly rare, so the
 * arithmetic fast path still covers real transcript text.
 */
function codePointUtf8Bytes(codePoint: number): number {
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  if (codePoint < 0x10000) return 3;
  return 4;
}

/** Only an unpaired surrogate reaches this slow path. */
function isLoneSurrogate(codePoint: number): boolean {
  return codePoint >= 0xD800 && codePoint <= 0xDFFF;
}

export function splitSessionTranscriptUtf8(value: string, maxBytes: number): readonly SessionTranscriptFragment[] {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('Fragment byte limit is invalid.');
  const totalBytes = Buffer.byteLength(value, 'utf8');
  if (totalBytes === 0) return [{ offsetBytes: 0, totalBytes: 0, text: '' }];
  const fragments: SessionTranscriptFragment[] = [];
  // Boundaries are tracked as UTF-16 indices and code-point widths are computed
  // arithmetically. Growing each fragment by concatenation, and asking Buffer
  // for the width of every single code point, dominated page assembly on large
  // fields; the split points are identical either way.
  let sliceStart = 0;
  let index = 0;
  let currentBytes = 0;
  let offsetBytes = 0;
  while (index < value.length) {
    const codePoint = value.codePointAt(index)!;
    const width = codePoint > 0xFFFF ? 2 : 1;
    const bytes = isLoneSurrogate(codePoint)
      ? Buffer.byteLength(value.slice(index, index + width), 'utf8')
      : codePointUtf8Bytes(codePoint);
    if (bytes > maxBytes) throw new Error('A Unicode code point exceeds the fragment byte limit.');
    if (currentBytes > 0 && currentBytes + bytes > maxBytes) {
      fragments.push({ offsetBytes, totalBytes, text: value.slice(sliceStart, index) });
      offsetBytes += currentBytes;
      sliceStart = index;
      currentBytes = 0;
    }
    index += width;
    currentBytes += bytes;
  }
  if (sliceStart < index) fragments.push({ offsetBytes, totalBytes, text: value.slice(sliceStart, index) });
  return fragments;
}

export function joinSessionTranscriptUtf8Fragments(fragments: readonly SessionTranscriptFragment[]): string {
  if (!fragments.length) throw new Error('At least one fragment is required.');
  const totalBytes = fragments[0]?.totalBytes;
  let offsetBytes = 0;
  let output = '';
  for (const fragment of fragments) {
    if (fragment.totalBytes !== totalBytes || fragment.offsetBytes !== offsetBytes) throw new Error('Fragments are not contiguous.');
    const bytes = Buffer.byteLength(fragment.text, 'utf8');
    offsetBytes += bytes;
    output += fragment.text;
  }
  if (offsetBytes !== totalBytes) throw new Error('Fragments do not cover the declared byte length.');
  return output;
}

export function fragmentSessionTranscriptPageField(
  itemId: string,
  field: SessionTranscriptPageFieldFragment['field'],
  value: string,
  maxBytes: number,
  fieldIndex?: number,
): readonly SessionTranscriptPageFieldFragment[] {
  if (!itemId || itemId.length > 256
    || (fieldIndex !== undefined && (!Number.isSafeInteger(fieldIndex) || fieldIndex < 0 || fieldIndex > 1_000_000))) {
    throw new Error('Fragment field input is invalid.');
  }
  const fieldIdentity = fieldIndex === undefined ? field : `${field}:${fieldIndex}`;
  return splitSessionTranscriptUtf8(value, maxBytes).map((fragment) => ({
    ...fragment,
    itemId,
    field,
    ...(fieldIndex === undefined ? {} : { fieldIndex }),
    fragmentId: `${itemId}:${fieldIdentity}:${fragment.offsetBytes}:${fragment.totalBytes}`,
  }));
}
