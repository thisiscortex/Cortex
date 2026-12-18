// Compact a cua-driver `tree_markdown` AX walk before it enters the model
// context. Measured on a real 691-element macOS walk (GitHub Trending in
// Firefox): the node content was ~5.4 KB while the repeated per-node action
// suffixes alone cost ~27 KB -- roughly 5x the content -- and the harness
// truncated the tree's useful tail (the page content) to fit. The model acts
// through element indices, and activatability follows from the role, so the
// inert per-node verbs below carry no decision value and are dropped. A
// suffix is kept verbatim when it contains a verb outside the inert set, so
// a future driver action (increment, decrement, zoomwindow, ...) can never
// be silently dropped.
//
// Inert because Cortex's computer-use vocabulary (click/type/key/scroll/drag,
// all routed through element indices) has no matching operation: press,
// confirm, pick and cancel are all "activate/dismiss" verbs the role already
// implies (AXButton presses, AXMenuItem picks, AXMenu cancels); showmenu,
// scrolltovisible, raise and focus describe driver-side affordances the model
// can never invoke.
const COMMON_AX_ACTIONS = new Set([
  'press', 'showmenu', 'scrolltovisible', 'raise', 'cancel', 'pick', 'focus', 'confirm',
]);

function verbsAreCommon(verbs) {
  const list = String(verbs ?? '')
    .split(',')
    .map((verb) => verb.trim())
    .filter(Boolean);
  return list.every((verb) => COMMON_AX_ACTIONS.has(verb));
}

function compactAxLine(line) {
  let keptRare = false;
  const dropOrKeep = (match, verbs) => {
    if (verbsAreCommon(verbs)) return '';
    keptRare = true;
    return match;
  };
  let out = String(line ?? '');
  // `[kind=head actions=[a,b]]` wrappers (observed: id= on the window node,
  // help= on buttons carrying a help string): drop the wrapper for id=, keep
  // the informative head for help=, then apply the common-verbs rule.
  out = out.replace(/ \[(id|help)=((?:[^\][]|"[^"]*")*?) actions=\[([^\][]*)\]\]/g, (match, kind, head, verbs) => {
    if (verbsAreCommon(verbs)) return kind === 'help' ? ` [${kind}=${head}]` : '';
    keptRare = true;
    return match;
  });
  // A lone `[id=...]` with no actions inside carries no model value.
  out = out.replace(/ \[id=(?:"[^"]*"|[^\][]*)\]/g, '');
  // Standalone `[actions=[...]]` suffix on ordinary nodes (the space
  // precedes the bracket, not the verb: `"label" [actions=[...]]`).
  out = out.replace(/ \[actions=\[([^\][]*)\]\]/g, dropOrKeep);
  // Safety net: a bare `actions=[...]` left inside any other wrapper.
  out = out.replace(/actions=\[([^\][]*)\]/g, dropOrKeep);
  // Tidy brackets left with a dangling space by a removal above.
  out = out.replace(/ +\]/g, ']');
  return { line: out, keptRare };
}

export function compactAxTree(treeMarkdown) {
  const input = typeof treeMarkdown === 'string' ? treeMarkdown : '';
  const lines = input.split('\n');
  let keptRareCount = 0;
  const compacted = lines.map((line) => {
    const { line: compactedLine, keptRare } = compactAxLine(line);
    if (keptRare) keptRareCount += 1;
    return compactedLine;
  });
  const text = compacted.join('\n');
  return {
    text,
    lines: lines.length,
    keptRareCount,
    inputBytes: Buffer.byteLength(input, 'utf8'),
    removedBytes: Buffer.byteLength(input, 'utf8') - Buffer.byteLength(text, 'utf8'),
  };
}
