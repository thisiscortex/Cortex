import React from 'react';
import { createRoot } from 'react-dom/client';
import { NewLocalSession } from '@/components/session-workspace/NewLocalSession';
import { NativeViewOcclusionProvider, useNativeViewOcclusionCount } from '@/components/NativeViewOcclusion';

const wait = () => new Promise(resolve => setTimeout(resolve, 55));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
function NewSessionMenuFixture({ draft, folder }: { draft: () => void; folder: () => void }) {
  const count = useNativeViewOcclusionCount();
  return <div data-menu-occlusion={count}><NewLocalSession provider="codex" openAgentDraft={draft} onNewFolder={folder} /></div>;
}

export async function verifyNewSessionContextMenu() {
  const previousClass = document.documentElement.className, previousStyle = document.documentElement.getAttribute('style');
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:24px;top:24px;width:240px;overflow:hidden';
  document.body.append(host);
  const root = createRoot(host);
  let drafts = 0, folders = 0;
  try {
    for (const light of [false, true]) for (const scale of [1, 1.08, 1.3]) {
      document.documentElement.classList.toggle('theme-light', light);
      document.documentElement.style.setProperty('--font-scale', String(scale));
      root.render(<NativeViewOcclusionProvider><NewSessionMenuFixture key={`${light}:${scale}`} draft={() => { drafts++; }} folder={() => { folders++; }} /></NativeViewOcclusionProvider>);
      await wait();
      const button = host.querySelector<HTMLButtonElement>('.new-session-btn')!;
      const open = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: innerWidth - 1, clientY: innerHeight - 1 });
      const beforeDrafts = drafts, beforeFolders = folders;
      button.dispatchEvent(open); await wait();
      let menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="New session"]')!;
      check(open.defaultPrevented && menu && drafts === beforeDrafts, 'right-click must open the folder menu without creating a session');
      check(!host.contains(menu) && host.querySelector('[data-menu-occlusion="1"]'), 'menu must escape sidebar clipping and occlude native views');
      const bounds = menu.getBoundingClientRect();
      check(bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight, 'context menu must fit the viewport at every font scale');
      const create = menu.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
      check(create.textContent?.includes('Create new folder') && document.activeElement === create, 'folder action must be labelled and focused');
      create.click(); await wait();
      check(folders === beforeFolders + 1 && drafts === beforeDrafts && !document.querySelector('[role="menu"][aria-label="New session"]'), 'folder action must call the shared callback exactly once and dismiss');
      check(document.activeElement === button && host.querySelector('[data-menu-occlusion="0"]'), 'dismiss must restore focus and release native occlusion');
      button.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true })); await wait();
      menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="New session"]')!;
      check(menu, 'Shift+F10 must open the same menu');
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await wait();
      check(!document.querySelector('[role="menu"][aria-label="New session"]') && document.activeElement === button, 'Escape must close and return focus');
      button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true })); await wait();
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); await wait();
      check(!document.querySelector('[role="menu"][aria-label="New session"]'), 'outside pointer must dismiss the menu');
      button.click();
      check(drafts === beforeDrafts + 1 && folders === beforeFolders + 1, 'left-click must keep the existing new-session action');
      const folderButton = button.parentElement!.querySelector<HTMLButtonElement>('button:not(.new-session-btn)')!;
      check(folderButton.textContent === 'Folder' && folderButton.title.includes('Create new folder'), 'Folder button must sit beside New session and name its action');
      const row = button.getBoundingClientRect(), side = folderButton.getBoundingClientRect();
      check(side.left >= row.right && side.top < row.bottom && side.bottom > row.top && side.right <= host.getBoundingClientRect().right, 'Folder button must fit on the New session row');
      folderButton.click();
      check(folders === beforeFolders + 2 && drafts === beforeDrafts + 1, 'Folder button must call the shared folder callback without creating a session');
    }
  } finally {
    root.unmount(); host.remove(); document.documentElement.className = previousClass;
    if (previousStyle === null) document.documentElement.removeAttribute('style'); else document.documentElement.setAttribute('style', previousStyle);
  }
}
