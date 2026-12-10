'use client';

import { useAppStore } from '@/lib/stores/app-store';

/**
 * Compatibility subscription for existing chat surfaces. Markdown link/code
 * leaves also subscribe directly so memoized blocks receive install/uninstall
 * updates without requiring a parent bubble to rebuild its formatted nodes.
 */
export function useFilePreviewChips(): void {
  useAppStore((state) => state.filePreviewExtensions);
}
