'use client';

import { useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ComposerMenuContext, type ComposerMenuSection } from './composerMenu';

/** Keep feature controls mounted while presenting their UI in the + menu. */
export function ComposerMenuGroup({ section, children }: { section: ComposerMenuSection; children: ReactNode }) {
  const hosts = useContext(ComposerMenuContext);
  if (hosts === null) return <>{children}</>;
  const host = hosts[section];
  return host ? createPortal(children, host) : null;
}
