import BigNumber from 'bignumber.js';
import type {
  UsageEvent,
  UsageProvider,
  UsageScanIndex,
  UsageSessionRow,
  UsageSummaryResponse,
  UsageSummaryRow,
  UsageSummarySeries,
  UsageTokenBuckets,
} from './types';
import { costUsdToNumber, eventCostUsdExact } from './pricing';
import {
  addTokenBuckets,
  apiTokens,
  dateDaysAgo,
  emptyTokenBuckets,
  localDay,
  projectLabel,
  todayDay,
  tokenTotal,
} from './util';

export type UsageGroupBy = 'project' | 'provider' | 'model';

export interface UsageSummaryParams {
  from?: string | null;
  to?: string | null;
  groupBy?: UsageGroupBy | null;
}

interface CostAcc {
  costUsd: BigNumber;
  unpricedTokens: number;
  hasPriced: boolean;
}

interface GroupAcc extends CostAcc {
  key: string;
  label: string;
  providers: Set<UsageProvider>;
  tokens: UsageTokenBuckets;
  days: Map<string, DayAcc>;
}

interface DayAcc extends CostAcc {
  day: string;
  tokens: UsageTokenBuckets;
  providers: Map<UsageProvider, ProviderPointAcc>;
}

interface ProviderPointAcc extends CostAcc {
  provider: UsageProvider;
  tokens: UsageTokenBuckets;
}

interface RowAcc extends CostAcc {
  project: string;
  projectLabel: string;
  provider: UsageProvider;
  model: string;
  tokens: UsageTokenBuckets;
  sessions: Set<string>;
}

const eventCache = new WeakMap<UsageScanIndex, UsageEvent[]>();
const summaryCache = new WeakMap<UsageScanIndex, Map<string, UsageSummaryResponse>>();

export function buildUsageSummary(index: UsageScanIndex, params: UsageSummaryParams = {}): UsageSummaryResponse {
  const range = normalizeRange(params.from, params.to);
  const groupBy = normalizeGroupBy(params.groupBy);
  const cacheKey = `${todayDay()}:${range.from}:${range.to}:${groupBy}`;
  const cached = summaryCache.get(index)?.get(cacheKey);
  if (cached) return cached;
  const groups = new Map<string, GroupAcc>();
  const rows = new Map<string, RowAcc>();
  const totals = {
    tokens: emptyTokenBuckets(),
    costUsd: new BigNumber(0),
    unpricedTokens: 0,
    hasPriced: false,
    sessions: new Set<string>(),
    projects: new Set<string>(),
  };

  for (const event of allUsageEvents(index)) {
    const day = localDay(event.timestamp);
    if (!day || day < range.from || day > range.to) continue;
    const cost = eventCostUsdExact(event.model, event.tokens);
    const unpricedTokens = cost == null ? tokenTotal(event.tokens) : 0;

    addTokenBuckets(totals.tokens, event.tokens);
    addCost(totals, cost, unpricedTokens);
    totals.sessions.add(`${event.provider}:${event.sessionId}`);
    totals.projects.add(event.cwd);

    const groupKey = groupKeyFor(event, groupBy);
    const group = getGroup(groups, groupKey, groupLabelFor(event, groupBy));
    addUsageToGroup(group, event, day, cost, unpricedTokens);

    const rowKey = `${event.cwd}\0${event.provider}\0${event.model}`;
    const row = getRow(rows, rowKey, event);
    addUsageToRow(row, event, cost, unpricedTokens);
  }

  const sortedGroups = Array.from(groups.values()).sort(compareAccs);
  const topGroups = sortedGroups.slice(0, 12);
  const foldedGroups = sortedGroups.slice(12);
  if (foldedGroups.length) topGroups.push(foldOtherGroups(foldedGroups));

  const totalCostUsd = totals.hasPriced ? costUsdToNumber(totals.costUsd) : (apiTokens(totals.tokens).total ? null : 0);
  const totalForPercent = totalCostUsd && totalCostUsd > 0 ? totalCostUsd : apiTokens(totals.tokens).total;

  const summary: UsageSummaryResponse = {
    range,
    totals: {
      costUsd: totalCostUsd,
      unpricedTokens: totals.unpricedTokens,
      tokens: apiTokens(totals.tokens),
      sessions: totals.sessions.size,
      projects: totals.projects.size,
    },
    series: topGroups.map(finalizeSeries),
    rows: Array.from(rows.values())
      .sort(compareAccs)
      .map((row): UsageSummaryRow => {
        const rowCost = finalizeCost(row);
        const valueForPercent = totalCostUsd && totalCostUsd > 0 ? (rowCost || 0) : apiTokens(row.tokens).total;
        return {
          project: row.project,
          projectLabel: row.projectLabel,
          provider: row.provider,
          model: row.model,
          tokens: apiTokens(row.tokens),
          costUsd: rowCost,
          unpricedTokens: row.unpricedTokens,
          sessions: row.sessions.size,
          percentOfTotal: totalForPercent ? valueForPercent / totalForPercent : 0,
        };
      }),
  };
  const cachedSummaries = summaryCache.get(index) || new Map<string, UsageSummaryResponse>();
  if (cachedSummaries.size >= 12) cachedSummaries.delete(cachedSummaries.keys().next().value!);
  cachedSummaries.set(cacheKey, summary);
  summaryCache.set(index, cachedSummaries);
  return summary;
}

export function buildUsageSessionRows(index: UsageScanIndex, params: {
  project?: string | null;
  day?: string | null;
  from?: string | null;
  to?: string | null;
  provider?: UsageProvider | null;
} = {}): UsageSessionRow[] {
  const titles = sessionTitleMap(index);
  const hasRange = !!params.from || !!params.to;
  const range = hasRange ? normalizeRange(params.from, params.to) : null;
  const rows = new Map<string, RowAcc & { day: string; id: string; events: number }>();

  for (const event of allUsageEvents(index)) {
    const day = localDay(event.timestamp);
    if (!day) continue;
    if (params.project && event.cwd !== params.project) continue;
    if (params.day && day !== params.day) continue;
    if (!params.day && range && (day < range.from || day > range.to)) continue;
    if (params.provider && event.provider !== params.provider) continue;

    const key = `${day}\0${event.cwd}\0${event.provider}\0${event.model}\0${event.sessionId}`;
    let row = rows.get(key);
    if (!row) {
      row = {
        id: event.sessionId,
        day,
        project: event.cwd,
        projectLabel: projectLabel(event.cwd),
        provider: event.provider,
        model: event.model,
        tokens: emptyTokenBuckets(),
        costUsd: new BigNumber(0),
        unpricedTokens: 0,
        hasPriced: false,
        sessions: new Set([event.sessionId]),
        events: 0,
      };
      rows.set(key, row);
    }
    const cost = eventCostUsdExact(event.model, event.tokens);
    const unpricedTokens = cost == null ? tokenTotal(event.tokens) : 0;
    addUsageToRow(row, event, cost, unpricedTokens);
    row.events++;
  }

  return Array.from(rows.values())
    .sort(compareAccs)
    .map((row) => ({
      id: row.id,
      title: titles.get(`${row.provider}:${row.id}`) || null,
      project: row.project,
      projectLabel: row.projectLabel,
      provider: row.provider,
      model: row.model,
      day: row.day,
      tokens: apiTokens(row.tokens),
      costUsd: finalizeCost(row),
      unpricedTokens: row.unpricedTokens,
      events: row.events,
    }));
}

export function allUsageEvents(index: UsageScanIndex): UsageEvent[] {
  const cached = eventCache.get(index);
  if (cached) return cached;
  const events: UsageEvent[] = [];
  const seen = new Set<string>();
  for (const file of Object.values(index.files)) {
    for (const event of file.events || []) {
      if (event.dedupKey) {
        if (seen.has(event.dedupKey)) continue;
        seen.add(event.dedupKey);
      }
      events.push(event);
    }
  }
  eventCache.set(index, events);
  return events;
}

/** The same bucket, pricing and unpriced-token rules used by dashboard rows. */
export function summarizeUsageEvents(events: readonly UsageEvent[]) {
  const tokens = emptyTokenBuckets();
  const cost = { costUsd: new BigNumber(0), unpricedTokens: 0, hasPriced: false };
  for (const event of events) {
    addTokenBuckets(tokens, event.tokens);
    const priced = eventCostUsdExact(event.model, event.tokens);
    addCost(cost, priced, priced == null ? tokenTotal(event.tokens) : 0);
  }
  return { tokens: apiTokens(tokens), costUsd: finalizeCost(cost),
    unpricedTokens: cost.unpricedTokens, events: events.length };
}

export function normalizeRange(from?: string | null, to?: string | null): { from: string; to: string } {
  const cleanFrom = normalizeDay(from);
  const cleanTo = normalizeDay(to);
  const fallbackTo = todayDay();
  const fallbackFrom = dateDaysAgo(29);
  if (cleanFrom && cleanTo && cleanFrom <= cleanTo) return { from: cleanFrom, to: cleanTo };
  if (cleanFrom && !cleanTo) return { from: cleanFrom, to: fallbackTo };
  if (!cleanFrom && cleanTo) return { from: dateDaysAgo(29), to: cleanTo };
  return { from: fallbackFrom, to: fallbackTo };
}

function normalizeDay(value?: string | null): string | null {
  if (!value) return null;
  const match = value.match(/^\d{4}-\d{2}-\d{2}/);
  return match?.[0] || null;
}

function normalizeGroupBy(value?: string | null): UsageGroupBy {
  return value === 'provider' || value === 'model' ? value : 'project';
}

function getGroup(groups: Map<string, GroupAcc>, key: string, label: string): GroupAcc {
  let group = groups.get(key);
  if (!group) {
    group = {
      key,
      label,
      providers: new Set(),
      tokens: emptyTokenBuckets(),
      costUsd: new BigNumber(0),
      unpricedTokens: 0,
      hasPriced: false,
      days: new Map(),
    };
    groups.set(key, group);
  }
  return group;
}

function getRow(rows: Map<string, RowAcc>, key: string, event: UsageEvent): RowAcc {
  let row = rows.get(key);
  if (!row) {
    row = {
      project: event.cwd,
      projectLabel: projectLabel(event.cwd),
      provider: event.provider,
      model: event.model,
      tokens: emptyTokenBuckets(),
      costUsd: new BigNumber(0),
      unpricedTokens: 0,
      hasPriced: false,
      sessions: new Set(),
    };
    rows.set(key, row);
  }
  return row;
}

function addUsageToGroup(group: GroupAcc, event: UsageEvent, day: string, cost: BigNumber | null, unpricedTokens: number): void {
  group.providers.add(event.provider);
  addTokenBuckets(group.tokens, event.tokens);
  addCost(group, cost, unpricedTokens);

  let dayAcc = group.days.get(day);
  if (!dayAcc) {
    dayAcc = {
      day,
      tokens: emptyTokenBuckets(),
      providers: new Map(),
      costUsd: new BigNumber(0),
      unpricedTokens: 0,
      hasPriced: false,
    };
    group.days.set(day, dayAcc);
  }
  addTokenBuckets(dayAcc.tokens, event.tokens);
  addCost(dayAcc, cost, unpricedTokens);

  let providerAcc = dayAcc.providers.get(event.provider);
  if (!providerAcc) {
    providerAcc = {
      provider: event.provider,
      tokens: emptyTokenBuckets(),
      costUsd: new BigNumber(0),
      unpricedTokens: 0,
      hasPriced: false,
    };
    dayAcc.providers.set(event.provider, providerAcc);
  }
  addTokenBuckets(providerAcc.tokens, event.tokens);
  addCost(providerAcc, cost, unpricedTokens);
}

function addUsageToRow(row: RowAcc, event: UsageEvent, cost: BigNumber | null, unpricedTokens: number): void {
  addTokenBuckets(row.tokens, event.tokens);
  addCost(row, cost, unpricedTokens);
  row.sessions.add(event.sessionId);
}

function addCost(acc: CostAcc, cost: BigNumber | null, unpricedTokens: number): void {
  if (cost == null) {
    acc.unpricedTokens += unpricedTokens;
  } else {
    acc.costUsd = acc.costUsd.plus(cost);
    acc.hasPriced = true;
  }
}

function finalizeSeries(group: GroupAcc): UsageSummarySeries {
  const provider = group.providers.size === 1 ? Array.from(group.providers)[0] : 'mixed';
  return {
    key: group.key,
    label: group.label,
    provider,
    costUsd: finalizeCost(group),
    unpricedTokens: group.unpricedTokens,
    tokens: apiTokens(group.tokens),
    points: Array.from(group.days.values())
      .sort((a, b) => a.day.localeCompare(b.day))
      .map((day) => ({
        day: day.day,
        costUsd: finalizeCost(day),
        unpricedTokens: day.unpricedTokens,
        tokens: apiTokens(day.tokens),
        providers: Array.from(day.providers.values())
          .sort((a, b) => a.provider.localeCompare(b.provider))
          .map((providerAcc) => ({
            provider: providerAcc.provider,
            costUsd: finalizeCost(providerAcc),
            unpricedTokens: providerAcc.unpricedTokens,
            tokens: apiTokens(providerAcc.tokens),
          })),
      })),
  };
}

function foldOtherGroups(groups: GroupAcc[]): GroupAcc {
  const other: GroupAcc = {
    key: 'other',
    label: 'Other',
    providers: new Set(),
    tokens: emptyTokenBuckets(),
    costUsd: new BigNumber(0),
    unpricedTokens: 0,
    hasPriced: false,
    days: new Map(),
  };

  for (const group of groups) {
    for (const provider of group.providers) other.providers.add(provider);
    addTokenBuckets(other.tokens, group.tokens);
    addCost(other, group.hasPriced ? group.costUsd : null, group.unpricedTokens);
    for (const day of group.days.values()) {
      let existing = other.days.get(day.day);
      if (!existing) {
        existing = {
          day: day.day,
          tokens: emptyTokenBuckets(),
          providers: new Map(),
          costUsd: new BigNumber(0),
          unpricedTokens: 0,
          hasPriced: false,
        };
        other.days.set(day.day, existing);
      }
      addTokenBuckets(existing.tokens, day.tokens);
      addCost(existing, day.hasPriced ? day.costUsd : null, day.unpricedTokens);
      for (const providerAcc of day.providers.values()) {
        let existingProvider = existing.providers.get(providerAcc.provider);
        if (!existingProvider) {
          existingProvider = {
            provider: providerAcc.provider,
            tokens: emptyTokenBuckets(),
            costUsd: new BigNumber(0),
            unpricedTokens: 0,
            hasPriced: false,
          };
          existing.providers.set(providerAcc.provider, existingProvider);
        }
        addTokenBuckets(existingProvider.tokens, providerAcc.tokens);
        addCost(existingProvider, providerAcc.hasPriced ? providerAcc.costUsd : null, providerAcc.unpricedTokens);
      }
    }
  }

  return other;
}

function finalizeCost(acc: CostAcc): number | null {
  return acc.hasPriced ? costUsdToNumber(acc.costUsd) : null;
}

function compareAccs(a: CostAcc & { tokens: UsageTokenBuckets }, b: CostAcc & { tokens: UsageTokenBuckets }): number {
  const aRank = a.hasPriced ? a.costUsd : new BigNumber(tokenTotal(a.tokens)).dividedBy(1_000_000_000);
  const bRank = b.hasPriced ? b.costUsd : new BigNumber(tokenTotal(b.tokens)).dividedBy(1_000_000_000);
  return bRank.comparedTo(aRank) ?? 0;
}

function groupKeyFor(event: UsageEvent, groupBy: UsageGroupBy): string {
  if (groupBy === 'provider') return event.provider;
  if (groupBy === 'model') return event.model;
  return event.cwd;
}

function groupLabelFor(event: UsageEvent, groupBy: UsageGroupBy): string {
  if (groupBy === 'provider') return providerLabel(event.provider);
  if (groupBy === 'model') return event.model;
  return projectLabel(event.cwd);
}

function providerLabel(provider: UsageProvider): string {
  if (provider === 'claude') return 'Claude';
  if (provider === 'codex') return 'Codex';
  if (provider === 'meta') return 'Meta';
  return 'Antigravity';
}

function sessionTitleMap(index: UsageScanIndex): Map<string, string> {
  const titles = new Map<string, string>();
  for (const file of Object.values(index.files)) {
    for (const entry of file.sessionTitles || []) {
      titles.set(`${file.provider}:${entry.sessionId}`, entry.title);
    }
  }
  return titles;
}
