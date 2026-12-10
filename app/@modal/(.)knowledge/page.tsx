'use client';

import { useRouter } from 'next/navigation';
import KnowledgeGraphApp from '@/components/KnowledgeGraphApp';

export default function KnowledgeModal() {
  const router = useRouter();
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'var(--cortex-bg)',
        overflow: 'auto',
      }}
    >
      <KnowledgeGraphApp onClose={() => router.back()} />
    </div>
  );
}
