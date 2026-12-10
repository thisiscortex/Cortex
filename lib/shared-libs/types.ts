/** One directory tree the dedupe may rewrite. */
export interface DedupeRoot {
  label: string;
  path: string;
  /**
   * `native` (what the default app roots use): native libraries anywhere plus any large file
   * inside `site-packages`. `all` (the default) also takes model weights (`.safetensors`, `.bin`,
   * `.gguf`, `.pt`) anywhere, which is only right where nothing writes them in place.
   */
  kinds?: 'native' | 'all';
}

export interface DedupeOptions {
  /** Default true in callers that expose it to users; the core requires an explicit choice via `dedupeRoots(roots, { dryRun })`. */
  dryRun?: boolean;
  /** Files smaller than this are never touched. Default 1 MiB. */
  minBytes?: number;
  /** Store directory. Default `<data>/shared-libs/store`. */
  storeDir?: string;
  /** Tests only: replaces `fs.linkSync` to simulate EXDEV. */
  linkImpl?: (existing: string, created: string) => void;
  /** Tests only: awaited after the temp link exists and before the atomic rename (the window a kill must survive). */
  afterTempLink?: (target: string) => void | Promise<void>;
  /** Tests only: awaited before each path is replaced (lets a test kill the process mid-run). */
  beforeReplace?: (target: string, index: number) => void | Promise<void>;
}

export interface DedupePlanItem {
  sha256: string;
  size: number;
  executable: boolean;
  /** Distinct paths that end up as links to the one store file. */
  paths: string[];
  /** Bytes freed once every path is relinked. */
  bytesSaved: number;
  storeFile: string;
  createsStoreFile: boolean;
}

export interface DedupeSkip { path: string; reason: string }

export interface DedupeResult {
  status: 'done' | 'already-running';
  dryRun: boolean;
  storeDir: string;
  filesScanned: number;
  candidates: number;
  filesHashed: number;
  groups: DedupePlanItem[];
  relinked: number;
  /** Real bytes released (an inode counts only once its last link was replaced). In a dry run: what would be released. */
  bytesSaved: number;
  skipped: DedupeSkip[];
  pruned: Array<{ path: string; bytes: number }>;
  holder?: { pid: number; label?: string };
}
