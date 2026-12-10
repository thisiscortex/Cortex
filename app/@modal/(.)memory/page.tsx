'use client';

import { useRouter } from 'next/navigation';
import MemoryApp from '@/components/MemoryApp';

export default function MemoryModal() {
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
      <MemoryApp onClose={() => router.back()} />
    </div>
  );
}
