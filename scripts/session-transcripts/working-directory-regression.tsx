import React from 'react';
import { createRoot } from 'react-dom/client';
import { useLastActiveWorkingDirectory } from '@/components/session-workspace/hooks/useLastActiveWorkingDirectory';

function WorkingDirectoryFixture({ activeCwd }: { activeCwd?: string }) {
  const getCwd = useLastActiveWorkingDirectory(activeCwd);
  return <output>{getCwd()}</output>;
}

export async function verifyLastWorkingDirectory() {
  const key = 'cortex.last-active-working-directory';
  const saved = localStorage.getItem(key);
  localStorage.removeItem(key);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = async (activeCwd?: string, identity = 'session') => {
    root.render(<WorkingDirectoryFixture key={identity} activeCwd={activeCwd} />);
    await new Promise(resolve => setTimeout(resolve, 40));
    return host.textContent;
  };
  const check = (actual: unknown, expected: string) => {
    if (actual !== expected) throw new Error(`Last working folder: expected ${expected}, got ${actual}`);
  };
  try {
    check(await render(), '');
    check(await render('/first/project'), '/first/project');
    check(await render(), '/first/project'); // Draft does not replace the active folder.
    check(await render('/second/project'), '/second/project');
    check(await render(), '/second/project');
    check(await render(undefined, 'relaunch'), '/second/project');
  } finally {
    root.unmount(); host.remove();
    if (saved === null) localStorage.removeItem(key); else localStorage.setItem(key, saved);
  }
}
