// pointer_context: what the user was pointing at when they sent this message.
// macOS only. The host captures only when this tool is called, and only the one
// window under the recorded point.

export const POINTER_CONTEXT_TOOLS = [
  {
    name: 'pointer_context',
    description: [
      'See what the user\'s mouse pointer was on when they sent the current message: the app, window, accessibility element (role, title/value, ancestors, nearby text) and screenshots with a red ring at the pointer (crop around the point, plus the whole window unless includeWindowImage is false).',
      'Call it only when the user refers to a place on screen instead of naming it ("this", "here", "where my mouse is", "ici", "ce bouton"). Do not call it otherwise.',
      'The position was recorded when the message was sent; the images are captured now. Check ageMs, cursorMovedSinceMark, windowMovedOrResized and warnings before relying on them. app.isCortex says the window is Cortex; app.isBuilderDevRun says it is the Cortex Builder development app, whose source is app.builderTarget.workspace.',
      'On a Cortex window itself element is null (warning own_window): read the images.',
      'fresh:true reads the current pointer position instead, e.g. to confirm a change after the app reloaded; pass includeWindowImage:false then to save context.',
    ].join(' '),
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        fresh: { type: 'boolean', description: 'Use the pointer position now instead of the one recorded with the message.' },
        includeWindowImage: { type: 'boolean', description: 'Also return a downscaled image of the whole window (default true).' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
];

export const POINTER_CONTEXT_TOOL_NAMES = new Set(POINTER_CONTEXT_TOOLS.map(({ name }) => name));

const NEXT_STEP = {
  no_turn: 'Ask the user to send the request again.',
  no_mark: 'No pointer position was recorded with this message (for example it was sent from the Chat HUD, a popup, or by voice in another app). Ask the user to point at the element and send the request again from the Cortex window.',
  mark_expired: 'Ask the user to point at the element again and resend.',
  disabled: 'Tell the user pointer context is off for this session.',
  permissions_required: 'Tell the user to allow Cortex under System Settings → Privacy & Security (Accessibility and Screen Recording). Do not open System Settings yourself.',
};

export async function callPointerContextTool(name, args, { request, capability, turnId }) {
  if (!POINTER_CONTEXT_TOOL_NAMES.has(name) || !capability || !turnId) {
    throw new Error('pointer_context requires an active Cortex turn.');
  }
  const body = {};
  if (typeof args?.fresh === 'boolean') body.fresh = args.fresh;
  if (typeof args?.includeWindowImage === 'boolean') body.includeWindowImage = args.includeWindowImage;
  // The first read of a Chromium/Electron app waits ~2 s for its accessibility tree.
  const value = await request('/api/pointer-context', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': capability, 'X-Cortex-Turn-Id': turnId },
    body: JSON.stringify(body),
  }, 30_000, 'Reading the pointer context timed out.');
  return formatPointerContextResult(value);
}

/** MCP result for a pointer_context host reply: JSON details plus one image part per capture. */
export function formatPointerContextResult(value) {
  if (value?.ok === false) {
    const hint = NEXT_STEP[value.code];
    return { content: [{ type: 'text', text: JSON.stringify({ ...value, ...(hint ? { nextStep: hint } : {}) }) }], isError: true };
  }
  const { images = [], ...details } = value || {};
  const content = [{ type: 'text', text: JSON.stringify(details) }];
  for (const image of images) {
    content.push({ type: 'text', text: `${image.kind === 'crop' ? 'Crop around the pointer' : 'Whole window'} (${image.width}×${image.height} px); the red ring centre is at x=${Math.round(image.point.x)}, y=${Math.round(image.point.y)}.` });
    content.push({ type: 'image', data: image.data, mimeType: image.mimeType });
  }
  return { content, structuredContent: details };
}
