import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { useUsageData } from '../../components/usage/useUsageData';

type GroupBy = 'project' | 'provider' | 'model';

interface FixtureOptions {
  open?: boolean;
  from?: string;
  to?: string;
  groupBy?: GroupBy;
}

interface FixtureSnapshot {
  summary: ReturnType<typeof useUsageData>['summary'];
  quota: ReturnType<typeof useUsageData>['quota'];
  loading: boolean;
  error: string | null;
}

declare global {
  interface Window {
    usageDashboardHarness: {
      history: FixtureSnapshot[];
      refresh: (refresh?: boolean) => void;
      render: (options?: FixtureOptions) => void;
      snapshot: () => FixtureSnapshot;
      unmount: () => void;
    };
  }
}

const host = document.getElementById('fixture')!;
const root = createRoot(host);
let current: Required<FixtureOptions> = {
  open: false,
  from: '2026-10-01',
  to: '2026-10-07',
  groupBy: 'project',
};
let snapshot: FixtureSnapshot = { summary: null, quota: null, loading: false, error: null };
let refresh = (_refresh = false) => {};

function Fixture({ options }: { options: Required<FixtureOptions> }) {
  const usage = useUsageData(options.open, { from: options.from, to: options.to }, options.groupBy);
  snapshot = {
    summary: usage.summary,
    quota: usage.quota,
    loading: usage.loading,
    error: usage.error,
  };
  refresh = usage.loadUsage;

  React.useEffect(() => {
    window.usageDashboardHarness.history.push(snapshot);
  }, [usage.summary, usage.quota, usage.loading, usage.error]);

  return <output data-testid="usage-dashboard-state">{JSON.stringify(snapshot)}</output>;
}

function render(options: FixtureOptions = {}) {
  current = { ...current, ...options };
  flushSync(() => root.render(<Fixture options={current} />));
}

window.usageDashboardHarness = {
  history: [],
  refresh: (force = false) => refresh(force),
  render,
  snapshot: () => snapshot,
  unmount: () => flushSync(() => root.unmount()),
};

render();
