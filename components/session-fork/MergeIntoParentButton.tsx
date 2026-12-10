'use client';

import { useEffect, useState } from 'react';
import { GitMerge } from 'lucide-react';
import type { ForkLineageUi, Provider } from '../session-workspace/types';
import { providerLabel } from '../session-workspace/providerInfo';
import { MergeSessionDialog } from './MergeSessionDialog';

/** Header action on a continue-fork child: merge its new turns back into the parent session. */
export function MergeIntoParentButton({ lineage, childProvider, onMerged }: {
  readonly lineage: ForkLineageUi;
  readonly childProvider: Provider;
  readonly onMerged: () => void;
}) {
  const [folderFork, setFolderFork] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/session-forks/${encodeURIComponent(lineage.forkId)}`, { cache: 'no-store' })
      .then((response) => response.json())
      .then((status) => { if (!cancelled) setFolderFork(status?.folderFork === true); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [lineage.forkId]);

  const label = folderFork
    ? 'Folder forks have their own copy of the project and cannot be merged back'
    : `Merge into parent: ${lineage.source.title} (${providerLabel(lineage.source.provider)})`;

  return (
    <>
      <button
        type="button"
        className="browser-quick-btn"
        onClick={() => setOpen(true)}
        disabled={folderFork}
        aria-label={label}
        title={label}
      >
        <GitMerge className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
      </button>
      {open && (
        <MergeSessionDialog
          lineage={lineage}
          childProvider={childProvider}
          onClose={() => setOpen(false)}
          onMerged={() => {
            setOpen(false);
            onMerged();
          }}
        />
      )}
    </>
  );
}
