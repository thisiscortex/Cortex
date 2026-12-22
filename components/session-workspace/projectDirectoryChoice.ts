/** Parse the conflict-only part of the project-directory route defensively. */
export function projectDirectoryConflictCandidates(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const record = payload as Record<string, unknown>;
  if (record.reason !== 'conflict' || !Array.isArray(record.candidates)) return [];
  const unique = new Set<string>();
  for (const candidate of record.candidates) {
    if (typeof candidate !== 'string' || !candidate.trim() || candidate.length > 32_768) continue;
    unique.add(candidate);
    if (unique.size >= 100) break;
  }
  return [...unique];
}
