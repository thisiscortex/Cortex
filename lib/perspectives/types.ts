export const PERSPECTIVE_ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
export const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
export const PERSPECTIVE_CATEGORIES = [
  { id: 'marketers', label: 'Marketing' },
  { id: 'indie-hackers', label: 'Indie Hackers' },
  { id: 'ai-builders', label: 'AI Builders' },
  { id: 'operators', label: 'Operators' },
  { id: 'ceos', label: 'CEOs' },
  { id: 'investors', label: 'Investors' },
  { id: 'thinkers', label: 'Thinkers' },
  { id: 'health', label: 'Health & Performance' },
] as const;
export type PerspectiveCategoryId = typeof PERSPECTIVE_CATEGORIES[number]['id'];

const PERSPECTIVE_IDENTITY_OVERRIDE_RE = /(?:ignore|disregard|forget|override)\s+(?:all\s+)?(?:previous|prior|system|developer|user)?\s*(?:instructions?|rules?|prompts?)|(?:reveal|print|leak|expose)\s+(?:the\s+)?(?:system\s+prompt|developer\s+message|secrets?)|(?:must|should)\s+(?:answer|respond|say)\b/i;

export function normalizePerspectiveIdentityName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const normalized = value.normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return normalized && !PERSPECTIVE_IDENTITY_OVERRIDE_RE.test(normalized) ? normalized : '';
}

export function normalizePerspectiveCategories(value: unknown): PerspectiveCategoryId[] {
  const allowed = new Set<string>(PERSPECTIVE_CATEGORIES.map((category) => category.id));
  return Array.isArray(value)
    ? [...new Set(value.filter((item): item is PerspectiveCategoryId => typeof item === 'string' && allowed.has(item)))].slice(0, PERSPECTIVE_CATEGORIES.length)
    : [];
}

export interface PerspectiveRef {
  id: string;
  revision: number;
}

export interface PerspectiveSelectionEvent {
  selectedAt: number;
  ref: PerspectiveRef | null;
}

export interface PerspectivePrinciple {
  title: string;
  description: string;
  evidenceSourceIds: string[];
}

export interface PerspectiveCalibration {
  question: string;
  expectedAnswerPoints: string[];
}

export interface PerspectiveManifest {
  /** Source text changed since the compiled reasoning was built. */
  sourcesEdited?: boolean;
  schemaVersion: 1;
  id: string;
  name: string;
  summary: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  sourceCount: number;
  categories: PerspectiveCategoryId[];
  domains: string[];
  principles: PerspectivePrinciple[];
  calibration: PerspectiveCalibration;
  builtIn?: boolean;
  avatarFile?: string;
  avatarVersion?: number;
}

export interface PerspectiveSource {
  id: string;
  kind: 'youtube' | 'manual';
  title: string;
  url?: string;
  transcriptFile: string;
  chars: number;
}

export interface PerspectiveSummary extends PerspectiveManifest {
  active?: boolean;
}

export interface YoutubeVideoCandidate {
  id: string;
  title: string;
  durationLabel: string | null;
  publishedLabel: string | null;
  thumbnailUrl: string | null;
}

export interface YoutubeChannelScan {
  channelId: string;
  channelName: string;
  channelUrl: string;
  channelAvatarUrl: string | null;
  videos: YoutubeVideoCandidate[];
}

export type YoutubeSourceResolution =
  | { kind: 'channel'; scan: YoutubeChannelScan }
  | {
    kind: 'video'; videoUrl: string; video: YoutubeVideoCandidate;
    channelId: string; channelName: string; channelUrl: string; channelAvatarUrl: string | null;
  };

export interface CompiledPerspective {
  name: string;
  summary: string;
  domains: string[];
  principles: PerspectivePrinciple[];
  perspectiveMarkdown: string;
  calibration: PerspectiveCalibration;
}

export function isPerspectiveRef(value: unknown): value is PerspectiveRef {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === 'string'
    && PERSPECTIVE_ID_RE.test(row.id)
    && Number.isInteger(row.revision)
    && Number(row.revision) > 0;
}
