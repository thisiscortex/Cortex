/**
 * Puts an image on the system clipboard as PNG, the one image type every paste target accepts.
 * The bytes come from the viewer's already-read file, so nothing is fetched or re-read from disk.
 */
export async function copyImageToClipboard(base64: string, mime: string): Promise<void> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  await copyImageBlob(new Blob([bytes], { type: mime || 'image/png' }));
}

/** Same, for an image that is already a Blob (for example one fetched from a same-origin URL). */
export async function copyImageBlob(source: Blob): Promise<void> {
  const png = source.type === 'image/png' ? source : await toPng(source);
  // The desktop app writes through its main process: the web API needs focus and a user gesture.
  const native = (window as unknown as { claudeSessions?: { clipboard?: { writeImage?: (png: ArrayBuffer) => Promise<unknown> } } }).claudeSessions?.clipboard?.writeImage;
  if (native) {
    await native(await png.arrayBuffer());
    return;
  }
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('clipboard_image_unsupported');
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}

async function toPng(source: Blob): Promise<Blob> {
  const url = URL.createObjectURL(source);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth || 1;
    canvas.height = image.naturalHeight || 1;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('clipboard_image_unsupported');
    context.drawImage(image, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('clipboard_image_unsupported'))), 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
