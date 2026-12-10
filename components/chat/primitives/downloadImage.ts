const EXTENSION_BY_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/heic': 'heic',
};

function imageFilename(name: string, type: string): string {
  const base = name.trim().replace(/[\\/:*?"<>|]+/g, '-') || 'image';
  if (/\.[a-z0-9]{2,5}$/i.test(base)) return base;
  return `${base}.${EXTENSION_BY_TYPE[type] || 'png'}`;
}

/**
 * Saves a chat image (a data: URL or a same-origin proxied file) under a
 * readable name. Fetching into a blob first makes `download` work for both.
 */
export async function downloadImage(url: string, name: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Image request failed with ${res.status}.`);
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = imageFilename(name, blob.type);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 0);
}
