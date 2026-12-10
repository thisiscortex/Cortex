'use client';

import { useEffect, useState } from 'react';
import { DopamineMobileLinkModal } from './DopamineMobileLinkModal';
import { DOPAMINE_MOBILE_LINK_OPEN_EVENT } from './dopamineMobileLinkBridge';

export { openDopamineMobileLink } from './dopamineMobileLinkBridge';

/** Mounted once next to the product navigation; shows the pairing dialog when the sidebar entry fires. */
export default function DopamineMobileLinkHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(DOPAMINE_MOBILE_LINK_OPEN_EVENT, show);
    return () => window.removeEventListener(DOPAMINE_MOBILE_LINK_OPEN_EVENT, show);
  }, []);
  return open ? <DopamineMobileLinkModal onClose={() => setOpen(false)} /> : null;
}
