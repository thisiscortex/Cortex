'use strict';

// What the window tools do, and the few words the voice model gets back.
function createOwnWindows({ hud, showCortex }) {
  const need = (ok) => { if (!ok) throw new Error('The Jarvis HUD is not open.'); };
  return async function ownWindows(name) {
    if (name === 'hide_hud') { need(hud().setJarvisCollapsed(true)); return 'The HUD is now a red dot.'; }
    if (name === 'show_hud') { need(hud().setJarvisCollapsed(false)); need(hud().raiseJarvis()); return 'The HUD is shown.'; }
    if (name === 'bring_hud_to_front') { need(hud().raiseJarvis()); return 'The HUD is in front.'; }
    if (name === 'show_cortex') { await showCortex(); return 'Cortex is in front.'; }
    throw new Error(`Unknown tool: ${name}`);
  };
}

module.exports = { createOwnWindows };
