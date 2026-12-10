export interface TurnBaseline {
  baselineId: string;
  createdAt: string;
  repoRoot: string;
  branch: string;
  head: string | null;
  turnId?: string;
  completedAt?: string;
  finalizedAt?: string;
  state?: 'running' | 'done' | 'stopped' | 'error' | 'incomplete' | 'legacy';
  promptExcerpt?: string;
  summary?: { files: number; additions: number; deletions: number };
  files?: GitReviewFile[];
  legacy?: boolean;
  undoneAt?: string;
}

export interface GitReviewFile {
  path: string;
  oldPath?: string;
  status: string;
  additions: number;
  deletions: number;
  binary?: boolean;
}

export interface GitBranch {
  name: string;
  current: boolean;
}

export interface GitReviewData {
  cwd: string;
  repoRoot: string;
  branch: string;
  branches: GitBranch[];
  head: string | null;
  baselineId?: string;
  baselineCreatedAt?: string;
  baselineTurnId?: string;
  selectedFile?: string;
  summary: { files: number; additions: number; deletions: number };
  files: GitReviewFile[];
  turnBaselines: TurnBaseline[];
  turnBaselinesOffset?: number;
  turnBaselinesHasMore?: boolean;
  baselineState?: TurnBaseline['state'];
  baselineLegacy?: boolean;
  baselineFinalizedAt?: string;
  baselineUndoneAt?: string;
  diff: string;
}
