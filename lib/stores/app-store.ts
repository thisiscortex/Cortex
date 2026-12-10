import { create } from 'zustand';
import { createFileViewerSlice, type FileViewerSlice } from './slices/file-viewer-slice';
import {
  createCliUpdateBusySlice,
  type CliUpdateBusySlice,
} from './slices/cli-update-busy-slice';
import {
  createFilePreviewSlice,
  type FilePreviewSlice,
} from './slices/file-preview-slice';
import {
  createComposerDraftSlice,
  type ComposerDraftSlice,
} from './slices/composer-draft-slice';
import {
  createMessageRevealSlice,
  type MessageRevealSlice,
} from './slices/message-reveal-slice';
import {
  createInstalledProductsSlice,
  type InstalledProductsSlice,
} from './slices/installed-products-slice';
import {
  createWorkspaceLayoutSlice,
  type WorkspaceLayoutSlice,
} from './slices/workspace-layout-slice';
import {
  createSessionSideChatSlice,
  type SessionSideChatSlice,
} from './slices/session-side-chat-slice';
import {
  createSessionStateSlice,
  type SessionStateSlice,
} from './slices/session-state-slice';
import {
  createTurnControlSlice,
  type TurnControlSlice,
} from './slices/turn-control-slice';
import {
  createVoiceModelGateSlice,
  type VoiceModelGateSlice,
} from './slices/voice-model-gate-slice';
import {
  createVoiceStateSlice,
  type VoiceStateSlice,
} from './slices/voice-state-slice';

/**
 * The one shared Zustand store for state with real fan-out across unrelated
 * parts of the app. Composed cleanly of domain slices under `lib/stores/slices/`.
 * See AGENTS.md's "Component structure and file budgets" section.
 */
export type AppStore =
  & FileViewerSlice
  & CliUpdateBusySlice
  & ComposerDraftSlice
  & FilePreviewSlice
  & InstalledProductsSlice
  & MessageRevealSlice
  & WorkspaceLayoutSlice
  & SessionSideChatSlice
  & SessionStateSlice
  & TurnControlSlice
  & VoiceStateSlice
  & VoiceModelGateSlice;

export const useAppStore = create<AppStore>()((...a) => ({
  ...createFileViewerSlice(...a),
  ...createCliUpdateBusySlice(...a),
  ...createComposerDraftSlice(...a),
  ...createFilePreviewSlice(...a),
  ...createInstalledProductsSlice(...a),
  ...createMessageRevealSlice(...a),
  ...createWorkspaceLayoutSlice(...a),
  ...createSessionSideChatSlice(...a),
  ...createSessionStateSlice(...a),
  ...createTurnControlSlice(...a),
  ...createVoiceStateSlice(...a),
  ...createVoiceModelGateSlice(...a),
}));

export * from './slices/cli-update-busy-slice';
export * from './slices/composer-draft-slice';
export * from './slices/file-preview-slice';
export * from './slices/file-viewer-slice';
export * from './slices/installed-products-slice';
export * from './slices/message-reveal-slice';
export * from './slices/workspace-layout-slice';
export * from './slices/session-side-chat-slice';
export * from './slices/session-state-slice';
export * from './slices/turn-control-slice';
export * from './slices/voice-state-slice';
export * from './slices/voice-model-gate-slice';
