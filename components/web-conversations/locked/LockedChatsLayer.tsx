'use client';

import type { LockedChatsController } from './useLockedChats';
import LockedChatsMenu from './LockedChatsMenu';
import LockedChatsPinDialog from './LockedChatsPinDialog';

/** Mount once per chat list: renders the row menu and the PIN dialog. */
export default function LockedChatsLayer({ controller }: { controller: LockedChatsController }) {
  if (!controller.enabled) return null;
  return (
    <>
      {controller.menu && (
        <LockedChatsMenu menu={controller.menu} onChoose={controller.chooseMenuAction} onClose={controller.closeMenu} />
      )}
      {controller.dialog && (
        <LockedChatsPinDialog
          // Remount per action so the PIN field never carries over.
          key={`${controller.dialog.purpose}:${controller.dialog.chat?.id ?? ''}`}
          dialog={controller.dialog}
          pending={controller.pending}
          onSubmit={controller.submitPin}
          onClose={controller.closeDialog}
        />
      )}
    </>
  );
}
