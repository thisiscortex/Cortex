'use strict';

/**
 * Sequences hide/restore across every owner of a `WebContentsView` attached
 * to the main window (internal browser, HTML preview, AI Trader, …) so a
 * HUD entry can hide the main window without stranding one of those views
 * floating above an always-on-top HUD
 * (plans/cortex-chat-hud/03-target-architecture.md §4
 * "Hiding the main window must hide its attached views").
 *
 * Each owner keeps its own state; this coordinator only sequences calls in
 * a fixed order: detach/hide every owner, hide the main window, and on
 * restore, re-attach in the reverse order.
 *
 * Note: today only the chat-hud controller registers with this coordinator.
 * The existing internal-browser and AI Trader controllers
 * (electron/internal-browser-main.js, electron/ai-trader-main.js) manage
 * their own `WebContentsView` visibility directly against the main window
 * and are not yet wired through here — connecting them is follow-up work
 * flagged in plans/cortex-chat-hud/README.md, not done in this pass, because
 * it requires changing those large, sensitive controllers' own lifecycle
 * rather than just adding a new coordinator.
 */
function createAttachedViewCoordinator() {
  /** @type {Map<string, {hide: () => void, restore: () => void}>} */
  const owners = new Map();
  let registrationOrder = [];

  function register(id, { hide, restore }) {
    if (typeof hide !== 'function' || typeof restore !== 'function') {
      throw new Error('attached-view-coordinator: owner must provide hide() and restore()');
    }
    owners.set(id, { hide, restore });
    registrationOrder = registrationOrder.filter((existing) => existing !== id);
    registrationOrder.push(id);
  }

  function unregister(id) {
    owners.delete(id);
    registrationOrder = registrationOrder.filter((existing) => existing !== id);
  }

  /** Hides every registered owner's view, in registration order. Never throws on an individual owner failure. */
  function hideAll() {
    for (const id of registrationOrder) {
      try {
        owners.get(id)?.hide();
      } catch {
        // One owner's failure must not block hiding the rest, or block the main-window hide that follows.
      }
    }
  }

  /** Restores every registered owner's view, in reverse registration order. Never throws on an individual owner failure. */
  function restoreAll() {
    for (const id of [...registrationOrder].reverse()) {
      try {
        owners.get(id)?.restore();
      } catch {
        // Same as hideAll: one bad owner must not prevent the rest from restoring.
      }
    }
  }

  return { register, unregister, hideAll, restoreAll };
}

module.exports = { createAttachedViewCoordinator };
