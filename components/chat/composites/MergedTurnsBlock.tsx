'use client';

import { GitMerge } from 'lucide-react';
import type { ChatMessage } from '@/lib/types';
import type { AssistantBrand } from '../types';
import { MessageRow } from './MessageRow';
import styles from './MergedTurnsBlock.module.css';

export interface MergedTurnsBlockData {
  readonly key: string;
  /** The block joins the parent right before its first user message at or after this time. */
  readonly createdAt: string;
  readonly label: string;
  readonly brand: AssistantBrand;
  readonly messages: readonly ChatMessage[];
}

/** Read-only turns merged in from another session; display-only, never part of the parent's own transcript indices. */
export function MergedTurnsBlock({ block }: { readonly block: MergedTurnsBlockData }) {
  return (
    <div className={styles.block} role="group" aria-label={block.label}>
      <div className={styles.label}>
        <GitMerge size={13} strokeWidth={2.3} aria-hidden="true" />
        <span>{block.label}</span>
      </div>
      {block.messages.map((message, index) => (
        <MessageRow key={`${block.key}-${index}`} msg={message} brand={block.brand} />
      ))}
    </div>
  );
}

/** Index of the message each block joins before; blocks with no later user message go at the end (-1). */
export function mergedTurnsPlacement(messages: readonly ChatMessage[], blocks: readonly MergedTurnsBlockData[]): Map<number, MergedTurnsBlockData[]> {
  const placement = new Map<number, MergedTurnsBlockData[]>();
  for (const block of blocks) {
    const createdAt = Date.parse(block.createdAt);
    if (!Number.isFinite(createdAt)) continue;
    let index = messages.findIndex((message) => message.role === 'user'
      && message.timestamp !== undefined
      && Date.parse(String(message.timestamp)) >= createdAt);
    // Joining before the first loaded row means the merge belongs to an earlier, unloaded page.
    if (index === 0) continue;
    if (index < 0) index = messages.length;
    placement.set(index, [...(placement.get(index) || []), block]);
  }
  return placement;
}
