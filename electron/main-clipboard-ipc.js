'use strict';

const MAX_CLIPBOARD_WRITE_CHARS = 2_000_000;
const MAX_CLIPBOARD_IMAGE_BYTES = 64 * 1024 * 1024;

// Electron removed `clipboard` from renderer and preload contexts, so the
// workspace bridge reaches the system clipboard through the main process.
function registerMainClipboardIpc({ ipcMain, clipboard, ClipboardItem, nativeImage, getMainWindow }) {
  function assertSender(event) {
    const main = getMainWindow();
    if (!main || main.isDestroyed() || event.sender !== main.webContents
      || (event.senderFrame && event.senderFrame !== main.webContents.mainFrame)) {
      throw new Error('Only the Cortex workspace can use the clipboard.');
    }
  }
  ipcMain.handle('clipboard:read', (event) => {
    assertSender(event);
    return clipboard.readText();
  });
  ipcMain.handle('clipboard:write', async (event, text) => {
    assertSender(event);
    if (typeof text !== 'string' || text.length > MAX_CLIPBOARD_WRITE_CHARS) throw new Error('Clipboard text is invalid.');
    await clipboard.writeText(text);
    return true;
  });
  // PNG bytes from the renderer. The web ClipboardItem API needs focus and a user gesture the
  // viewer cannot always prove, so the image goes through the main process like text does.
  ipcMain.handle('clipboard:write-image', async (event, bytes) => {
    assertSender(event);
    const size = bytes && typeof bytes.byteLength === 'number' ? bytes.byteLength : 0;
    if (!(bytes instanceof ArrayBuffer || ArrayBuffer.isView(bytes)) || size === 0 || size > MAX_CLIPBOARD_IMAGE_BYTES) {
      throw new Error('Clipboard image is invalid.');
    }
    const buffer = ArrayBuffer.isView(bytes) ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : Buffer.from(bytes);
    // Decoding first refuses bytes that are not an image before anything touches the clipboard.
    if (nativeImage.createFromBuffer(buffer).isEmpty()) throw new Error('Clipboard image could not be decoded.');
    // Electron 45's clipboard has no writeImage: images go in as a ClipboardItem blob.
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([buffer], { type: 'image/png' }) })]);
    return true;
  });
}

module.exports = { MAX_CLIPBOARD_IMAGE_BYTES, MAX_CLIPBOARD_WRITE_CHARS, registerMainClipboardIpc };
