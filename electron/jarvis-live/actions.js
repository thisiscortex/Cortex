'use strict';

// What Jarvis Live did on the computer, so the chat it came from can be told.
const LIMIT = 200;

/** One action in words. Typed text is counted, never copied: it may be private. */
function describe(name, args) {
  switch (name) {
    case 'open_app': return `open_app "${String(args.name).slice(0, 80)}"`;
    case 'press_key': return `press_key ${String(args.key).slice(0, 40)}`;
    case 'type_text': return `type_text ${args.text.length} characters${args.submit ? ', then return' : ''}`;
    case 'click': return `${args.double ? 'double ' : ''}${args.button === 'right' ? 'right ' : ''}click at ${args.x},${args.y}`;
    case 'drag': return `drag from ${args.x},${args.y} to ${args.to_x},${args.to_y}`;
    case 'scroll': return `scroll ${args.dy > 0 ? 'down' : 'up'} at ${args.x},${args.y}`;
    case 'wait': return `wait ${args.seconds} seconds`;
    default: return name;
  }
}

function createActionLog(now = () => new Date()) {
  let lines = [];
  return {
    clear() { lines = []; },
    add(name, args, error) {
      const outcome = error ? `failed: ${String(error.message || error).replace(/\s+/g, ' ').slice(0, 120)}` : 'ok';
      lines = [...lines, `${now().toTimeString().slice(0, 8)} ${describe(name, args)} - ${outcome}`].slice(-LIMIT);
    },
    list: () => [...lines],
  };
}

module.exports = { createActionLog };
