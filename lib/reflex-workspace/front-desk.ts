import { INBOUND_CALL_RESULT_NAMESPACE, INBOUND_CALL_RESULT_TOOLS } from '@/lib/voice/inbound-call-result';
import { askPublicReflex, publicReflexes, type PublicReflex } from './gate';
import { ReflexWorkspaceError } from './roles';

/**
 * Public Reflexes for the Call Assistant receptionist. Caller ID on a phone call
 * can be faked, so this channel is public for every number, the owner's included.
 */
export const FRONT_DESK_TOOL = 'ask_front_desk' as const;

export interface FrontDesk {
  dynamicTools: readonly Record<string, unknown>[];
  prompt: string;
  answer(sessionId: string, args: unknown): Promise<Record<string, unknown>>;
}

/** Null when nothing is public, which leaves the receptionist exactly as it was. */
export function frontDesk(
  list: () => PublicReflex[] = publicReflexes,
  ask: typeof askPublicReflex = askPublicReflex,
): FrontDesk | null {
  let offered: PublicReflex[];
  try {
    offered = list();
  } catch {
    return null;
  }
  if (!offered.length) return null;
  const [namespace] = INBOUND_CALL_RESULT_TOOLS;
  return {
    dynamicTools: [{
      ...namespace,
      tools: [...namespace.tools, {
        type: 'function',
        name: FRONT_DESK_TOOL,
        description: 'Get the answer to the caller\'s question from one of the listed public services. It only answers; it books, sends and changes nothing.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            number: { type: 'integer', minimum: 1, maximum: offered.length },
            fields: { type: 'object', additionalProperties: { type: 'string' } },
          },
          required: ['number', 'fields'],
        },
      }],
    }],
    prompt: [
      `You may also call ${INBOUND_CALL_RESULT_NAMESPACE}.${FRONT_DESK_TOOL} during the call when the caller asks about one of these services:`,
      ...offered.map(({ workspace, fields }, index) =>
        `${index + 1}. ${JSON.stringify(workspace.name)} needs fields: ${fields.map((field) => `${field.name} (${field.type})`).join(', ')}`),
      'Collect every listed field from the caller first. Tell them the reply in your own words. Never say something was booked, sent or changed.',
    ].join('\n'),
    async answer(sessionId, args) {
      const { number, fields } = (args || {}) as { number?: unknown; fields?: unknown };
      const entry = typeof number === 'number' ? offered[number - 1] : undefined;
      if (!entry) return { status: 'failed', reason: 'There is no service with that number.' };
      // Checked again now: the owner may have switched it off since the call began.
      if (!list().some((item) => item.workspace.id === entry.workspace.id)) {
        return { status: 'failed', reason: 'That service is not available.' };
      }
      try {
        return { status: 'answered', reply: await ask(entry.workspace, `call-assistant:${sessionId}`, fields) };
      } catch (error) {
        return { status: 'failed', reason: error instanceof ReflexWorkspaceError ? error.message : 'Could not answer.' };
      }
    },
  };
}
