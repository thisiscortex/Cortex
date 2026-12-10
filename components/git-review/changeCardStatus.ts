import type { MessageChangeSummary } from '@/lib/types';

export function changeStatusClass(status: string): string {
  const code = status.charAt(0).toLowerCase();
  if (code === 'a' || code === 'd' || code === 'r' || code === 'c') return code;
  return 'm';
}

export function changeStatusLabel(status: string): string {
  const code = status.charAt(0).toUpperCase();
  return ['A', 'D', 'R', 'C'].includes(code) ? code : 'M';
}

export function dominantChangeStatus(changes: MessageChangeSummary): string {
  if (!changes.files.length) return 'm';
  if (changes.files.every((file) => changeStatusClass(file.status) === 'a')) return 'a';
  if (changes.files.every((file) => changeStatusClass(file.status) === 'd')) return 'd';
  return 'm';
}
