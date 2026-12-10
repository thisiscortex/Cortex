import {
  getLinkStatus,
  isLinkError,
  sendSignal,
  sendTest,
  SIGNAL_TYPES,
  TIMESPANS,
  type LinkStatus,
  type StrategySignalInput,
} from './index';

// Agent-facing tools for the paired Dopamine mobile app. They only relay what the link module
// already exposes: the saved API key never leaves it, so no result here can contain it.
export const DOPAMINE_LINK_TOOLS = [
  'dopamine_link_status',
  'dopamine_link_check_push',
  'dopamine_link_send_live_signal',
] as const;
export type DopamineLinkTool = (typeof DOPAMINE_LINK_TOOLS)[number];

// A live signal may open a real order on the phone, so the call must carry this exact value.
export const DOPAMINE_LINK_LIVE_ACK = 'SEND_LIVE_SIGNAL';

export class DopamineLinkMcpError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) {
    super(message);
    this.name = 'DopamineLinkMcpError';
  }
}

export interface DopamineLinkDeps {
  getLinkStatus: () => LinkStatus;
  sendTest: () => Promise<unknown>;
  sendSignal: (input: StrategySignalInput) => Promise<unknown>;
}

const defaultDeps: DopamineLinkDeps = { getLinkStatus, sendTest, sendSignal };

const COIN_PAIR_RE = /^[A-Z0-9]{2,15}USDT?$/;
const STRATEGY_ID_RE = /^[a-z0-9._-]{1,64}$/i;
const MAX_STRATEGY_NAME_LENGTH = 64;
const LIVE_FIELDS = new Set(['acknowledgement', 'coinpair', 'resolution', 'signalType', 'strategyId', 'strategyName']);

export function isDopamineLinkTool(value: unknown): value is DopamineLinkTool {
  return typeof value === 'string' && (DOPAMINE_LINK_TOOLS as readonly string[]).includes(value);
}

export function parseLiveSignalArgs(args: Record<string, unknown>): StrategySignalInput {
  const unsupported = Object.keys(args).find((key) => !LIVE_FIELDS.has(key));
  if (unsupported) throw new DopamineLinkMcpError('invalid_arguments', `Argument is not supported: ${unsupported}`);
  if (args.acknowledgement !== DOPAMINE_LINK_LIVE_ACK) {
    throw new DopamineLinkMcpError(
      'acknowledgement_required',
      `A live signal may open a real order. Send it only when the user explicitly asked for it, with acknowledgement "${DOPAMINE_LINK_LIVE_ACK}".`,
      403,
    );
  }
  const { coinpair, resolution, signalType, strategyId, strategyName } = args;
  const problems: string[] = [];
  if (typeof coinpair !== 'string' || !COIN_PAIR_RE.test(coinpair)) problems.push('coinpair');
  if (typeof resolution !== 'string' || !(TIMESPANS as readonly string[]).includes(resolution)) problems.push('resolution');
  if (typeof signalType !== 'string' || !(SIGNAL_TYPES as readonly string[]).includes(signalType)) problems.push('signalType');
  if (typeof strategyId !== 'string' || !STRATEGY_ID_RE.test(strategyId)) problems.push('strategyId');
  if (strategyName !== undefined && (typeof strategyName !== 'string' || strategyName.length > MAX_STRATEGY_NAME_LENGTH)) problems.push('strategyName');
  if (problems.length) throw new DopamineLinkMcpError('invalid_arguments', `Invalid argument: ${problems.join(', ')}.`);
  return {
    coinpair: coinpair as string,
    resolution: resolution as string,
    signalType: signalType as string,
    strategyId: strategyId as string,
    ...(typeof strategyName === 'string' && strategyName ? { strategyName } : {}),
  };
}

export async function runDopamineLinkTool(
  tool: DopamineLinkTool,
  args: Record<string, unknown>,
  deps: DopamineLinkDeps = defaultDeps,
): Promise<Record<string, unknown>> {
  if (tool === 'dopamine_link_status') {
    return { status: deps.getLinkStatus() };
  }

  if (tool === 'dopamine_link_check_push') {
    const status = deps.getLinkStatus();
    if (!status.paired) {
      return {
        verdict: 'not-paired',
        hint: 'Scan the QR shown by the Dopamine mobile app (Strategy button) in the Dopamine Mobile panel first.',
        status,
      };
    }
    try {
      // A test signal never trades; it only proves the webhook accepts what this desktop sends.
      const result = await deps.sendTest();
      return {
        verdict: 'accepted',
        note: 'The Dopamine webhook accepted the test signal. Confirm on the phone: its connection status page shows the last test signal.',
        result,
        status: deps.getLinkStatus(),
      };
    } catch (error) {
      if (!isLinkError(error)) throw error;
      return { verdict: 'rejected', code: error.code, message: error.message, status: deps.getLinkStatus() };
    }
  }

  const signal = parseLiveSignalArgs(args);
  try {
    return { sent: true, result: await deps.sendSignal(signal) };
  } catch (error) {
    if (!isLinkError(error)) throw error;
    return { sent: false, code: error.code, message: error.message };
  }
}
