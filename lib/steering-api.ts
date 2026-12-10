import { NextResponse } from 'next/server';
import { activeTurnSnapshot, requestTurnSteer, TurnControlRequestError } from './turn-control-registry';
import { parseResponseStyleCommand } from './response-style/commands';

const MAX_STEERING_MESSAGE_LENGTH = 100_000;
const MAX_CLIENT_MESSAGE_ID_LENGTH = 200;

export async function handleSteerRequest(req: Request): Promise<NextResponse> {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Expected a JSON body' }, { status: 400 });

  const turnId = typeof body.turnId === 'string' ? body.turnId.trim() : '';
  const clientMessageId = typeof body.clientMessageId === 'string' ? body.clientMessageId.trim() : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';

  if (!turnId) return NextResponse.json({ error: 'A turnId is required' }, { status: 400 });
  if (!clientMessageId || clientMessageId.length > MAX_CLIENT_MESSAGE_ID_LENGTH) {
    return NextResponse.json({ error: 'A valid clientMessageId is required' }, { status: 400 });
  }
  if (!message) return NextResponse.json({ error: 'A steering message is required' }, { status: 400 });
  if (message.length > MAX_STEERING_MESSAGE_LENGTH) {
    return NextResponse.json({ error: 'The steering message is too long' }, { status: 413 });
  }

  // A style control only applies at a provider-turn boundary. Do not enqueue it
  // as normal steering, which would make the model believe its mode changed
  // while the persisted preference remains unchanged. Provider identity comes
  // exclusively from the active turn, never an untrusted steering payload.
  const activeTurn = activeTurnSnapshot(turnId);
  if (activeTurn) {
    const command = parseResponseStyleCommand(message, activeTurn.provider);
    if (command) {
      if (command.kind === 'invalid') {
        return NextResponse.json({ error: `Usage: /${command.commandName} [on|off|status]`, code: 'response_style_command_usage' }, { status: 400 });
      }
      return NextResponse.json({
        error: 'Response-style controls apply after this turn. Stop it first or use the response-style control for the next turn.',
        code: command.kind === 'collision' || command.kind === 'ambiguous' ? 'response_style_command_unavailable' : 'response_style_command_during_turn',
      }, { status: 409 });
    }
  }

  try {
    const result = await requestTurnSteer(turnId, { clientMessageId, message });
    return NextResponse.json(result, { status: result.disposition === 'native' ? 200 : 202 });
  } catch (error) {
    if (error instanceof TurnControlRequestError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: 'Could not steer the active turn', code: 'steer_failed' }, { status: 500 });
  }
}
