export interface FileTargetLocation {
  path: string;
  line?: number;
  column?: number;
  /** Initial HTML viewer surface. Omitted callers retain the source-first behavior. */
  preferredView?: 'ui' | 'code';
  /** Project root retained while following links through nested Markdown files. */
  projectRoot?: string;
  /** Do not recover a missing path by searching the project for the same basename. */
  exactPath?: boolean;
}

export interface FileViewerReadResult {
  path: string;
  name: string;
  size: number;
  mtimeMs: number;
  kind: 'text' | 'markdown' | 'image' | 'pdf' | 'video' | 'audio' | 'unsupported';
  language?: string;
  text?: string;
  base64?: string;
  mime?: string;
  offset: number;
  nextOffset: number | null;
  truncated: boolean;
  lineCount?: number;
}

export interface FileViewerBridge {
  read: (input: { path: string; offset?: number; maxBytes?: number; projectRoot?: string }) => Promise<FileViewerReadResult>;
  pick: () => Promise<{ path: string } | null>;
  openExternal: (path: string) => Promise<unknown>;
  reveal?: (path: string) => Promise<{ revealed: boolean; path: string }>;
  getPdfZoom?: () => Promise<{ zoom: number }>;
  setPdfZoom?: (zoom: number) => Promise<{ zoom: number }>;
  onEscape?: (callback: () => void) => () => void;
}

export interface FileViewerContext {
  target: FileTargetLocation;
  x: number;
  y: number;
  openLabel?: string;
}
