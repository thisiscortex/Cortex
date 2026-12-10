'use strict';

/**
 * Composes every system-global Cortex overlay behind the computer-control
 * bridge's existing arbitration surface. Capture hides all visible overlays;
 * a coordinate action relocates every overlay covering that point and restores
 * them in reverse order. This prevents the pet and Chat HUD from leaking into
 * screenshots or receiving an agent-generated click.
 */
function createDesktopOverlayArbitration(getControllers) {
  let movedControllers = [];

  function controllers() {
    const values = typeof getControllers === 'function' ? getControllers() : [];
    return Array.from(new Set((Array.isArray(values) ? values : []).filter(Boolean)));
  }

  async function prepareCapture() {
    const results = [];
    const prepared = [];
    try {
      for (const controller of controllers()) {
        results.push(await controller.prepareCapture());
        prepared.push(controller);
      }
    } catch (error) {
      for (const controller of prepared.reverse()) {
        try { await controller.restoreCapture(); } catch { /* Preserve original failure. */ }
      }
      throw error;
    }
    return { hidden: results.some((result) => result?.hidden === true) };
  }

  async function restoreCapture() {
    const results = [];
    let firstError = null;
    for (const controller of controllers().reverse()) {
      try { results.push(await controller.restoreCapture()); } catch (error) { firstError ||= error; }
    }
    if (firstError) throw firstError;
    return { restored: results.some((result) => result?.restored === true) };
  }

  async function beginClickArbitration(point) {
    movedControllers = [];
    for (const controller of controllers()) {
      let decision;
      try {
        decision = await controller.beginClickArbitration(point);
      } catch (error) {
        for (const moved of movedControllers.reverse()) {
          try { await moved.endClickArbitration(); } catch { /* Preserve original failure. */ }
        }
        movedControllers = [];
        throw error;
      }
      if (decision?.action === 'fail') {
        for (const moved of movedControllers.reverse()) await moved.endClickArbitration();
        movedControllers = [];
        return decision;
      }
      if (decision?.action === 'moved') movedControllers.push(controller);
    }
    return movedControllers.length > 0 ? { action: 'moved' } : { action: 'pass' };
  }

  async function endClickArbitration() {
    const active = movedControllers.reverse();
    movedControllers = [];
    for (const controller of active) await controller.endClickArbitration();
  }

  return { prepareCapture, restoreCapture, beginClickArbitration, endClickArbitration };
}

module.exports = { createDesktopOverlayArbitration };
