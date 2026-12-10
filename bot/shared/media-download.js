'use strict';

/**
 * Download a message's media through WhatsApp Web's own decrypt path.
 *
 * whatsapp-web.js `Message.downloadMedia()` calls
 * `downloadManager.downloadAndMaybeDecrypt()` without `mimetype`. Current
 * WhatsApp Web (2.3000.105556x) rejects that with "Unexpected mimetype
 * application/octet-stream for media type image", which surfaces in Node as a
 * bare minified error (`r`). This mirrors the library call and adds
 * `mimetype`, then falls back to the library if WhatsApp changes again.
 *
 * Resolves to `{ data, mimetype, filename, filesize }` (data is base64), or
 * `undefined` when the media is expired or unavailable.
 */
async function downloadMessageMedia(message) {
  const page = message?.client?.pupPage;
  // WhatsApp Web renamed the serialized id to `$1`; whatsapp-web.js still reads `_serialized`.
  const id = message?.id?._serialized || message?.id?.$1;
  if (!message?.hasMedia) return undefined;
  if (!page || !id) return message.downloadMedia();
  try {
    return await page.evaluate(async (msgId) => {
      const collections = window.require('WAWebCollections');
      const msg = collections.Msg.get(msgId)
        || (await collections.Msg.getMessagesById([msgId]))?.messages?.[0];
      if (!msg || !msg.mediaData || msg.mediaData.mediaStage === 'REUPLOADING') return null;
      if (msg.mediaData.mediaStage !== 'RESOLVED') {
        await msg.downloadMedia({ downloadEvenIfExpensive: true, rmrReason: 1 });
      }
      if (msg.mediaData.mediaStage.includes('ERROR') || msg.mediaData.mediaStage === 'FETCHING') return undefined;
      const qpl = { addAnnotations() { return this; }, addPoint() { return this; } };
      try {
        const decrypted = await window.require('WAWebDownloadManager').downloadManager.downloadAndMaybeDecrypt({
          directPath: msg.directPath,
          encFilehash: msg.encFilehash,
          filehash: msg.filehash,
          mediaKey: msg.mediaKey,
          mediaKeyTimestamp: msg.mediaKeyTimestamp,
          type: msg.type,
          mimetype: msg.mimetype,
          signal: new AbortController().signal,
          downloadQpl: qpl,
        });
        return {
          data: await window.WWebJS.arrayBufferToBase64Async(decrypted),
          mimetype: msg.mimetype,
          filename: msg.filename,
          filesize: msg.size,
        };
      } catch (error) {
        if (error && error.status === 404) return undefined;
        throw error;
      }
    }, id);
  } catch (error) {
    // WhatsApp Web changed again: let the library try before giving up.
    try {
      return await message.downloadMedia();
    } catch {
      throw error;
    }
  }
}

module.exports = { downloadMessageMedia };
