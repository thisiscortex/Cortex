'use strict';

// What the window tools do, and the few words the voice model gets back.
function createOwnWindows({ hud, showCortex, turboAccess }) {
  const need = (ok) => { if (!ok) throw new Error('The Jarvis HUD is not open.'); };
  return async function ownWindows(name, args) {
    if (name === 'hide_hud') { need(hud().setJarvisCollapsed(true)); return 'The HUD is now a red dot.'; }
    if (name === 'show_hud') { need(hud().setJarvisCollapsed(false)); need(hud().raiseJarvis()); return 'The HUD is shown.'; }
    if (name === 'bring_hud_to_front') { need(hud().raiseJarvis()); return 'The HUD is in front.'; }
    if (name === 'move_hud') {
      if (!hud().moveJarvis(args.position, args.screen)) throw new Error('The HUD could not move there: it is not open, or there is no such screen.');
      return `The HUD is at the ${args.position.replace('_', ' ')}.`;
    }
    if (name === 'show_cortex') { await showCortex(); return 'Cortex is in front.'; }
    // Cortex never takes input from the model, so its window is resized from here.
    if (name === 'cortex_full_screen') { (await showCortex()).setFullScreen(true); return 'Cortex is full screen.'; }
    if (name === 'cortex_exit_full_screen') { (await showCortex()).setFullScreen(false); return 'Cortex is no longer full screen.'; }
    if (name === 'switch_to_turbo') {
      // Asked before anything closes, so a plan that cannot use it keeps this call.
      const access = await turboAccess?.().catch(() => null);
      if (access?.eligible !== true) {
        throw new Error(access?.plan ? `Jarvis Turbo is not available on the ${access.plan} ChatGPT plan here. Tell the user.` : 'Jarvis Turbo is not available right now. Tell the user.');
      }
      await showCortex();
      need(hud().requestJarvisTurbo());
      return '';
    }
    if (name === 'switch_to_normal') {
      await showCortex();
      need(hud().requestJarvisNormal());
      return '';
    }
    throw new Error(`Unknown tool: ${name}`);
  };
}

module.exports = { createOwnWindows };
