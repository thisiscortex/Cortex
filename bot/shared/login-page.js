// Bridges WhatsApp Web's separate /login/ page into whatsapp-web.js's QR flow.
//
// WhatsApp Web now sends an unlinked session to /login/. That page never loads
// WAWebSocketModel, so whatsapp-web.js's inject() waits for a socket state that
// never arrives and initialize() rejects after 30 s ("Waiting failed: 30000ms
// exceeded") before any QR is emitted. Whether a session gets /login/ or the
// old in-app QR varies, which made the failure look intermittent.
//
// The login page renders its own QR from a `data-ref` attribute. We forward
// that value to the client's normal 'qr' event. After the phone scans it,
// WhatsApp navigates to the main app, and whatsapp-web.js's framenavigated
// handler injects again and emits 'authenticated' and 'ready' as usual.

const LOGIN_PATH = /^\/login(?:\/|$)/;

function installLoginObserverInPage() {
  const install = () => {
    if (window.__cortexLoginObserver || !document.documentElement) return;
    const inspect = () => {
      const button = Array.from(document.querySelectorAll('button'))
        .find((node) => node.textContent?.trim() === 'Use here');
      if (button && !window.__cortexTakeoverClicked) {
        window.__cortexTakeoverClicked = true;
        void window.cortexWhatsAppLoginEvent?.({ type: 'takeover' });
        button.click();
      }
      const ref = document.querySelector('[data-ref]')?.getAttribute('data-ref');
      if (ref && ref !== window.__cortexLastQrRef) {
        window.__cortexLastQrRef = ref;
        void window.cortexWhatsAppLoginEvent?.({ type: 'qr', ref });
      }
    };
    window.__cortexLoginObserver = new MutationObserver(inspect);
    window.__cortexLoginObserver.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    inspect();
  };
  if (document.documentElement) install();
  else addEventListener('DOMContentLoaded', install, { once: true });
}

function watchLoginPage(client, { intervalMs = 1000, log = () => {} } = {}) {
  let onLoginPage = false;
  let lastRef = null;
  let busy = false;
  let takeoverClicked = false;
  let waitingTicks = 0;
  let lastError = '';
  let bridgedPage = null;

  const tick = async () => {
    if (busy) return;
    const page = client.pupPage;
    if (!page || page.isClosed()) return;
    busy = true;
    try {
      if (bridgedPage !== page) {
        await page.exposeFunction('cortexWhatsAppLoginEvent', (event) => {
          if (event?.type === 'takeover') log('WhatsApp Web was open in another window; continuing in this Cortex worker.');
          if (event?.type === 'qr' && typeof event.ref === 'string' && event.ref && event.ref !== lastRef) {
            lastRef = event.ref;
            client.emit('qr', event.ref);
          }
        }).catch((error) => {
          if (!/already exists/i.test(String(error?.message || error))) throw error;
        });
        await page.evaluateOnNewDocument(installLoginObserverInPage);
        await page.evaluate(installLoginObserverInPage);
        bridgedPage = page;
      }
      const info = await page.evaluate(() => ({
        path: location.pathname,
        ref: document.querySelector('[data-ref]')?.getAttribute('data-ref') || null,
        tookOver: window.__cortexTakeoverClicked === true,
        buttons: Array.from(document.querySelectorAll('button'))
          .map((node) => node.textContent?.trim()).filter(Boolean).slice(0, 8),
      }));
      const nowOnLogin = LOGIN_PATH.test(info.path);
      if (nowOnLogin !== onLoginPage) log(nowOnLogin ? 'WhatsApp Web opened its login page.' : 'WhatsApp Web left its login page.');
      onLoginPage = nowOnLogin;
      if (!onLoginPage) {
        lastRef = null;
        takeoverClicked = false;
      } else if (info.tookOver && !takeoverClicked) {
        takeoverClicked = true;
        lastRef = null;
        log('WhatsApp Web was open in another window; continuing in this Cortex worker.');
      } else if (info.ref && info.ref !== lastRef) {
        lastRef = info.ref;
        client.emit('qr', info.ref);
      } else if (++waitingTicks % 10 === 0) {
        log(`WhatsApp login page is still waiting (buttons: ${info.buttons.join(', ') || 'none'}).`);
      }
    } catch (error) {
      // The page is navigating; the next tick reads the new document.
      const message = error instanceof Error ? error.message : String(error);
      if (message !== lastError) {
        lastError = message;
        log(`WhatsApp login-page check will retry: ${message.slice(0, 160)}`);
      }
    } finally {
      busy = false;
    }
  };

  const timer = setInterval(() => { void tick(); }, intervalMs);
  void tick();
  return {
    isOnLoginPage: () => onLoginPage,
    stop: () => clearInterval(timer),
  };
}

module.exports = { watchLoginPage, LOGIN_PATH };
