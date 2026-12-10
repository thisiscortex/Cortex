import { getGraphStatus, getGraphView, search } from '@/lib/knowledge-graph';
import { buildUsageQuota, buildUsageSessionRows, buildUsageSummary, getUsageScanState } from '@/lib/usage';
import { CortexToolError, type CortexToolArguments } from './contract';
import { getCliUpdateOverview } from '@/lib/cli-update-manager';
import { listCortexSkills } from '@/lib/cortex-skills/registry';
import type { EngineKind } from '@/lib/engines/types';
import { listMcpServers, listPlugins } from '@/lib/mcp';
import { listSkills } from '@/lib/skills';
import buildVersion from '@/version.json';
import { checkForUpdate, getUpdateStatus } from '@/lib/app-updater';
import { previewCouncil } from './council';

export async function readCortexTool(tool: string, args: CortexToolArguments): Promise<Record<string, unknown>> {
  if (tool === 'knowledge_search') return { ...search(String(args.query)) };
  if (tool === 'knowledge_neighbors') {
    const entityId = String(args.entityId);
    const graph = getGraphView({ focus: entityId });
    if (!graph.nodes.some((node) => node.id === entityId)) throw new CortexToolError('entity_not_found', 'Knowledge Graph entity not found.', 404);
    return { entityId, ...graph };
  }
  if (tool === 'knowledge_graph_status') {
    const { builtAt, stats } = getGraphStatus();
    return { builtAt, stats };
  }
  if (tool === 'provider_cli_status') {
    const overview = await getCliUpdateOverview(args.refresh === true);
    const providers = typeof args.provider === 'string'
      ? overview.providers.filter((item) => item.provider === args.provider)
      : overview.providers;
    return { providers, ...(overview.operation ? { operation: safeCliOperation(overview.operation) } : {}) };
  }
  if (tool === 'tooling_inventory') {
    const provider = args.provider as EngineKind;
    const refresh = args.refresh === true;
    const [servers, plugins, skills] = await Promise.allSettled([
      listMcpServers(provider, { refresh }),
      listPlugins(provider, { refresh }),
      Promise.resolve(listSkills(provider)),
    ]);
    const appGuides = listCortexSkills().filter((skill) => skill.app).map((skill) => ({ name: skill.name, description: skill.description, app: skill.app }));
    return {
      provider,
      mcpServers: settledSection(servers, 100, (server) => ({ name: server.name, transport: server.transport, status: server.status,
        removable: server.removable, pluginId: server.pluginId, managedBy: server.managedBy })),
      plugins: settledSection(plugins, 100, (plugin) => ({ id: plugin.id, name: plugin.name, marketplace: plugin.marketplace,
        version: plugin.version, installed: plugin.installed, enabled: plugin.enabled, appId: plugin.appId,
        appAccessible: plugin.appAccessible, appConnected: plugin.appConnected })),
      skills: settledSection(skills, 200, (skill) => ({ name: skill.name, description: skill.description,
        shortDescription: skill.shortDescription, source: skill.source })),
      appGuides: { ok: true, total: appGuides.length, items: appGuides.slice(0, 100), truncated: appGuides.length > 100 },
    };
  }
  if (tool === 'council_preview') return previewCouncil(args);
  if (tool === 'cortex_update_status') {
    const check = await checkForUpdate(buildVersion.tag || '');
    const status = getUpdateStatus();
    return { ...check, status: { state: status.state, progress: status.progress, phase: status.phase,
      hasError: status.error !== null, ...(status.platform ? { platform: status.platform } : {}) } };
  }

  const { index, scanning } = getUsageScanState();
  if (tool === 'usage_summary') {
    const summary = buildUsageSummary(index, {
      from: optionalString(args.from),
      to: optionalString(args.to),
      groupBy: args.groupBy as 'project' | 'provider' | 'model' | undefined,
    });
    const limit = optionalInteger(args.limit, 20);
    return {
      ...(scanning ? { scanning } : {}),
      range: summary.range,
      totals: summary.totals,
      rows: summary.rows.slice(0, limit),
      totalRows: summary.rows.length,
      series: summary.series.map(({ key, label, provider, costUsd, unpricedTokens, tokens }) => ({ key, label, provider, costUsd, unpricedTokens, tokens })),
    };
  }
  if (tool === 'usage_sessions') {
    const rows = buildUsageSessionRows(index, {
      project: optionalString(args.project),
      day: optionalString(args.day),
      from: optionalString(args.from),
      to: optionalString(args.to),
      provider: args.provider as 'claude' | 'codex' | 'meta' | 'antigravity' | undefined,
    });
    const offset = optionalInteger(args.offset, 0);
    const limit = optionalInteger(args.limit, 20);
    return { ...(scanning ? { scanning } : {}), rows: rows.slice(offset, offset + limit), offset, total: rows.length };
  }
  if (tool === 'quota_status') {
    const provider = args.provider as 'claude' | 'codex' | 'antigravity';
    return { ...(await buildUsageQuota(index, { provider })), ...(scanning ? { scanning } : {}) };
  }
  throw new CortexToolError('unknown_tool', 'Unknown Cortex tool.', 404);
}

function settledSection<T, R>(result: PromiseSettledResult<T[]>, limit: number, project: (item: T) => R) {
  if (result.status === 'rejected') return { ok: false, error: 'unavailable', total: null, items: [] as R[], truncated: false };
  return { ok: true, total: result.value.length, items: result.value.slice(0, limit).map(project), truncated: result.value.length > limit };
}

function safeCliOperation(operation: Awaited<ReturnType<typeof getCliUpdateOverview>>['operation']) {
  if (!operation) return undefined;
  return { id: operation.id, provider: operation.provider, action: operation.action, state: operation.state,
    progress: operation.progress, phase: operation.phase, startedAt: operation.startedAt,
    finishedAt: operation.finishedAt, hasError: operation.error !== null };
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function optionalInteger(value: unknown, fallback: number): number {
  return Number.isSafeInteger(value) ? Number(value) : fallback;
}
