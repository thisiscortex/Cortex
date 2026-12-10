import type { ChatMessage, MessageImage } from '@/lib/types';

interface SentAttachment {
  name: string;
  imageUrl?: string;
}

export function sentAttachmentMessage(text: string, attachments: readonly SentAttachment[], timestamp = new Date().toISOString()): ChatMessage {
  const images: MessageImage[] = attachments
    .filter((attachment): attachment is SentAttachment & { imageUrl: string } => !!attachment.imageUrl)
    .map(({ name, imageUrl }) => ({ name, url: imageUrl }));
  return {
    role: 'user',
    text: [text, ...attachments.filter((attachment) => !attachment.imageUrl).map(({ name }) => `📎 ${name}`)]
      .filter(Boolean).join('\n'),
    ...(images.length ? { images } : {}),
    timestamp,
  };
}

export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|bmp|svg|heic)$/i.test(file.name);
}

const localPreviews = new Map<string, { mounts: number; timer: ReturnType<typeof setTimeout> | null }>();
const remotePreviews = new Map<string, { localUrl: string; mounts: number; timer: ReturnType<typeof setTimeout> | null }>();

function hasRemotePreview(localUrl: string): boolean {
  for (const preview of remotePreviews.values()) {
    if (preview.localUrl === localUrl) return true;
  }
  return false;
}

function schedulePreviewRelease(url: string, delay: number): void {
  const preview = localPreviews.get(url);
  if (!preview) return;
  if (preview.timer) clearTimeout(preview.timer);
  preview.timer = setTimeout(() => {
    if (preview.mounts === 0 && !hasRemotePreview(url)) {
      URL.revokeObjectURL(url);
      localPreviews.delete(url);
    }
  }, delay);
}

/** Create a synchronous preview without reading or uploading image bytes. */
export function localPreviewMessage(text: string, files: readonly File[], timestamp = new Date().toISOString()): ChatMessage {
  return sentAttachmentMessage(text, files.map((file): SentAttachment => {
    if (!isImageFile(file)) return { name: file.name };
    const imageUrl = URL.createObjectURL(file);
    localPreviews.set(imageUrl, { mounts: 0, timer: null });
    // A navigation before the image mounts must not retain the Blob forever.
    schedulePreviewRelease(imageUrl, 10 * 60_000);
    return { name: file.name, imageUrl };
  }), timestamp);
}

/** Mounted previews keep their URL alive through draft adoption and React remounts. */
export function retainLocalPreviewUrl(url: string): () => void {
  const preview = localPreviews.get(url);
  if (!preview) return () => {};
  preview.mounts += 1;
  if (preview.timer) clearTimeout(preview.timer);
  preview.timer = null;
  return () => {
    preview.mounts -= 1;
    if (preview.mounts === 0) schedulePreviewRelease(url, 1000);
  };
}

/** Keep the local pixels available while a newly uploaded remote image loads. */
export function bridgeLocalPreview(previous: ChatMessage, next: ChatMessage): void {
  const localImages = previous.images || [];
  const remoteImages = next.images || [];
  localImages.forEach((image, index) => {
    const remote = remoteImages[index];
    const localUrl = image.url.startsWith('blob:') ? image.url : localPreviewForRemote(image.url);
    if (!localUrl || !remote || remote.url.startsWith('blob:') || !localPreviews.has(localUrl)) return;
    const existing = remotePreviews.get(remote.url);
    if (existing?.timer) clearTimeout(existing.timer);
    remotePreviews.set(remote.url, { localUrl, mounts: existing?.mounts || 0, timer: null });
    const local = localPreviews.get(localUrl)!;
    if (local.timer) clearTimeout(local.timer);
    local.timer = null;
    // Covers a navigation before the canonical image ever mounts.
    scheduleRemoteRelease(remote.url, 10 * 60_000);
  });
}

/** A partial canonical read may temporarily omit the latest user row or its images. */
export function retainLatestSubmittedImages(previous: readonly ChatMessage[] | null, next: ChatMessage[]): ChatMessage[] {
  const prior = previous?.findLast((message) => message.role === 'user');
  if (!prior?.images?.some((image) => image.url.startsWith('blob:') || localPreviewForRemote(image.url))) return next;
  const incomingIndex = next.findLastIndex((message) => message.role === 'user');
  if (incomingIndex < 0) return previous!.slice();
  const incoming = next[incomingIndex];
  const priorTime = Date.parse(String(prior.timestamp || ''));
  const incomingTime = Date.parse(String(incoming.timestamp || ''));
  if (Number.isFinite(priorTime) && Number.isFinite(incomingTime)) {
    if (incomingTime < priorTime - 5 * 60_000) return previous!.slice();
    if (incomingTime > priorTime + 5 * 60_000) return next;
  } else if (incoming.text !== prior.text) {
    return next;
  }
  if ((incoming.images?.length || 0) < prior.images.length) {
    const retained = next.slice();
    retained[incomingIndex] = { ...incoming, images: prior.images };
    return retained;
  }
  bridgeLocalPreview(prior, incoming);
  return next;
}

function scheduleRemoteRelease(url: string, delay: number): void {
  const preview = remotePreviews.get(url);
  if (!preview) return;
  if (preview.timer) clearTimeout(preview.timer);
  preview.timer = setTimeout(() => {
    if (preview.mounts > 0) return;
    remotePreviews.delete(url);
    schedulePreviewRelease(preview.localUrl, 1000);
  }, delay);
}

export function localPreviewForRemote(url: string): string | null {
  const localUrl = remotePreviews.get(url)?.localUrl;
  return localUrl && localPreviews.has(localUrl) ? localUrl : null;
}

export function retainRemotePreviewUrl(url: string): () => void {
  const preview = remotePreviews.get(url);
  if (!preview) return () => {};
  preview.mounts += 1;
  if (preview.timer) clearTimeout(preview.timer);
  preview.timer = null;
  return () => {
    preview.mounts -= 1;
    if (preview.mounts === 0) scheduleRemoteRelease(url, 1000);
  };
}
