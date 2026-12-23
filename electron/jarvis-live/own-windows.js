'use strict';

// What the window tools do, and the few words the voice model gets back.
function createOwnWindows({ hud, showCortex }) {
  const need = (ok) => { if (!ok) throw new Error('The Jarvis HUD is not open.'); };
  return async function ownWindows(name) {
    if (name === 'hide_hud') { need(hud().setJarvisCollapsed(true)); return 'The HUD is now a red dot.'; }
    if (name === 'show_hud') { need(hud().setJarvisCollapsed(false)); need(hud().raiseJarvis()); return 'The HUD is shown.'; }
    if (name === 'bring_hud_to_front') { need(hud().raiseJarvis()); return 'The HUD is in front.'; }
    if (name === 'show_cortex') { await showCortex(); return 'Cortex is in front.'; }
    // Cortex never takes input from the model, so its window is resized from here.
    if (name === 'cortex_full_screen') { (await showCortex()).setFullScreen(true); return 'Cortex is full screen.'; }
    if (name === 'cortex_exit_full_screen') { (await showCortex()).setFullScreen(false); return 'Cortex is no longer full screen.'; }
    throw new Error(`Unknown tool: ${name}`);
  };
}

module.exports = { createOwnWindows };
