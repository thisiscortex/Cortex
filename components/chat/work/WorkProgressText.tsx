'use client';

import { memo, useMemo } from 'react';
import { formatText } from '../../format';

/** Completed prose keeps its formatted nodes while another live step streams. */
export const WorkProgressText = memo(function WorkProgressText({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const content = useMemo(() => formatText(text, false, { streaming }), [text, streaming]);
  return (
    <div className="turn-progress-item">
      <span className="turn-progress-dot" aria-hidden="true" />
      <div className="turn-progress-copy">{content}</div>
    </div>
  );
});

export default WorkProgressText;
