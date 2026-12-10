'use client';

import { protectedFolderArea } from '@/lib/folder-access/area';
import FolderAccessNotice from './FolderAccessNotice';
import { useFolderAccess } from './useFolderAccess';
import styles from './folder-access.module.css';

/**
 * Replaces the generic error card when a send failed because macOS blocks the
 * session folder (`folder_access_denied`). No AI repair is offered: only the
 * user can grant the permission.
 */
export default function FolderAccessErrorCard({ cwd, message }: { cwd: string | null | undefined; message: string }) {
  const access = useFolderAccess(cwd);
  return (
    <div className={styles.cardHost} role="alert" data-folder-access-error>
      <FolderAccessNotice
        cwd={cwd}
        area={access.area}
        variant="card"
        checking={access.checking}
        onCheckAgain={() => access.recheck(true)}
      />
      {/* Folder unknown to the renderer: the server's sentence names it. */}
      {!protectedFolderArea(cwd) && <p className={styles.fallback}>{message}</p>}
    </div>
  );
}
