import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/**
 * Ported verbatim from CopilotKit/openbot `app/src/lib/utils.ts`
 * (commit 6826e11a, MIT). Kept under this name because `utils` says nothing.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
