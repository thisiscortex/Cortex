'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createChatLockController } = require('./chat-lock-main');

test('PIN broker keeps private key in main and sends only a generation key to Next', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-chat-lock-main-'));
  const handlers = new Map();
  const ipcMain = { handle: (name, handler) => handlers.set(name, handler), removeHandler: (name) => handlers.delete(name) };
  const frame = { url: 'http://127.0.0.1:3210/' };
  const webContents = { mainFrame: frame, send() {} };
  const window = { webContents, isDestroyed: () => false };
  const event = { sender: webContents, senderFrame: frame };
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(`safe:${value}`),
    decryptString: (value) => value.toString().replace(/^safe:/, ''),
  };
  const previousToken = process.env.ELECTRON_CHAT_LOCK_TOKEN;
  const previousFetch = global.fetch;
  process.env.ELECTRON_CHAT_LOCK_TOKEN = 'a'.repeat(64);
  const generationKey = crypto.randomBytes(32);
  let keyMaterial = null;
  let unlockedKey = null;
  global.fetch = async (input, init = {}) => {
    assert.equal(init.headers?.['x-cortex-chat-lock-token'], 'a'.repeat(64));
    const url = new URL(String(input));
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      if (body.action === 'create') {
        keyMaterial = { privateWrapper: body.privateWrapper, wrappedDek: crypto.publicEncrypt({ key: body.publicKeyPem, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, generationKey).toString('base64') };
        return new Response(JSON.stringify({ lock: { id: 'b'.repeat(32), scope: 'session', provider: 'claude', state: 'sealed', protectionLevel: 'canonical', targetCount: 1, touchIdEnabled: false, autoLockMinutes: 15, createdAt: '', updatedAt: '' } }), { status: 201, headers: { 'content-type': 'application/json' } });
      }
      if (body.action === 'unlock') {
        unlockedKey = Buffer.from(body.dek, 'base64');
        return Response.json({ lock: { id: body.lockId, state: 'unlocked' } });
      }
      return Response.json({ ok: true, locks: [] });
    }
    if (url.searchParams.get('lockId')) return Response.json(keyMaterial);
    return Response.json({ locks: [] });
  };
  try {
    const controller = createChatLockController({ app: { getPath: () => root }, ipcMain, safeStorage, systemPreferences: { canPromptTouchID: () => false }, getAppUrl: () => 'http://127.0.0.1:3210', getMainWindow: () => window });
    let createSettled = false;
    const eventLoopTurn = new Promise((resolve) => setTimeout(resolve, 0));
    const createPromise = handlers.get('chat-lock:create')(event, { scope: 'session', provider: 'claude', slug: 'slug', sessionId: 'session', pin: '1234', confirmPin: '1234', touchId: false, autoLockMinutes: 15 }).then((value) => {
      createSettled = true;
      return value;
    });
    await eventLoopTurn;
    assert.equal(createSettled, false, 'RSA generation and PIN KDF must not block the Electron main event loop');
    const created = await createPromise;
    assert.equal(created.id, 'b'.repeat(32));
    assert(keyMaterial?.privateWrapper?.ciphertext);
    let unlockSettled = false;
    const unlockEventLoopTurn = new Promise((resolve) => setTimeout(resolve, 0));
    const unlockPromise = handlers.get('chat-lock:unlock-pin')(event, { lockId: 'b'.repeat(32), pin: '1234' }).then((value) => {
      unlockSettled = true;
      return value;
    });
    await unlockEventLoopTurn;
    assert.equal(unlockSettled, false, 'PIN KDF must not block the Electron main event loop');
    await unlockPromise;
    assert.deepEqual(unlockedKey, generationKey);
    await assert.rejects(() => handlers.get('chat-lock:unlock-pin')(event, { lockId: 'b'.repeat(32), pin: '9999' }), /Incorrect PIN/);
    controller.dispose();
  } finally {
    generationKey.fill(0); fs.rmSync(root, { recursive: true, force: true });
    global.fetch = previousFetch;
    if (previousToken === undefined) delete process.env.ELECTRON_CHAT_LOCK_TOKEN; else process.env.ELECTRON_CHAT_LOCK_TOKEN = previousToken;
  }
});
