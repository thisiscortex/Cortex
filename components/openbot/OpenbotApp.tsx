'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconActivity,
  IconPlus,
  IconDeviceDesktop,
  IconFolder,
  IconPlayerPlay,
  IconPower,
  IconRefresh,
  IconRobot,
  IconSearch,
  IconSettings,
  IconShieldLock,
} from '@tabler/icons-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from './ui/input-group';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from './ui/empty';
import { AbstractAvatar, AbstractCardArt } from './agents/abstract-avatar';
import { FirstRun } from './FirstRun';
import { CopilotSetup } from './CopilotSetup';
import { Separator } from './ui/separator';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from './ui/item';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { PageEmpty, PageRows, PageSection, PageShell } from './layout/page-shell';
import { LiveScreen } from './computer/live-screen';
import { ActivityLog, type ActivityEntry, type ActivityKind } from './computer/activity-log';
import { api, type ConfigView, type OpStatus } from './lib/openbot-api';
import TreeView, { flattenTree, type INodeRendererProps } from 'react-accessible-treeview';
import { cn } from './lib/cn';

/**
 * The OpenBot dashboard.
 *
 * The shell is Cortex's; the screens inside it are ported from OpenBot's own
 * admin (commit 6826e11a, MIT) so a bot looks the same here as it does there —
 * see components/openbot/{ui,layout,computer}. What upstream cannot supply is
 * the data: its screens read a server that refuses to boot without CopilotKit
 * Intelligence, so every one of these is wired to Cortex's own /api/openbot
 * instead, which is where the policy and the audit trail live.
 */

type Computer = {
  botId: string;
  container: string;
  status: string;
  startedAt?: string;
  port?: number;
  url?: string;
};





type AuditRow = {
  at: string;
  event: string;
  botId: string;
  actor?: string;
  tool?: string;
  matched?: string | null;
  source?: string;
  mode?: string;
  host?: string;
  path?: string;
  command?: string;
  characters?: number;
  detail?: string;
};

type Policy = { mode: 'enforce' | 'dry-run'; deny: string[]; allow: string[] };

type ControlState = {
  holder?: 'bot' | 'human';
  reason?: string;
  requested?: boolean;
  secretWanted?: string;
};

/** What the stage on the right is showing. `screen` means one bot is selected. */
/** Derived from one list so a tab can never be valid in the type and unknown to the URL check. */
const TABS = ['bots', 'screen', 'activity', 'boundaries'] as const;
type Tab = typeof TABS[number];


declare global {
  interface Window {
    /** Present only inside the Electron dashboard window (electron/openbot-preload.js). */
    cortexOpenbot?: {
      askAboutBot?: (botId: string) => Promise<{ ok: boolean }>;
      /**
       * Take this window into the full OpenBot app, once it is answering.
       * Carries no URL — the main process decides where that is.
       */
      enterApp?: () => Promise<{ ok: boolean; error?: string; url?: string }>;
    };
  }
}

/**
 * The way back into the full OpenBot, for a window that landed here instead.
 *
 * Whether the app is actually answering cannot be seen from this page — it is
 * a different origin — so this does not try to guess. It asks the main
 * process, which probes and either moves the window or says why it did not.
 * A button that reports its own failure beats a status line that is a guess.
 */
function EnterAppBar() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [electron, setElectron] = useState(false);
  useEffect(() => { setElectron(typeof window.cortexOpenbot?.enterApp === 'function'); }, []);
  if (!electron) return null;

  const enter = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const opened = await window.cortexOpenbot?.enterApp?.();
      if (!opened?.ok) setProblem(opened?.error || 'OpenBot is not answering yet.');
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : 'Could not open OpenBot');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-card px-3 py-2">
      <p className="min-w-0 flex-1 text-sm">
        <span className="font-medium">You are set up for Copilot OpenBot.</span>{' '}
        {problem ?? 'Its channels and chat are one click away. Your bots below are the same either way.'}
      </p>
      <Button disabled={busy} onClick={() => void enter()} size="sm">
        {busy ? 'Opening…' : 'Open OpenBot'}
      </Button>
    </div>
  );
}

/**
 * Hand a bot to the Cortex workspace to talk about.
 *
 * There is no chat in this window on purpose — Cortex already owns sessions,
 * transcripts and memory. Absent in a plain browser, where there is no
 * workspace window to focus, so the button is not drawn rather than drawn dead.
 */
function useAskAboutBot(): ((botId: string) => void) | null {
  const [available, setAvailable] = useState(false);
  useEffect(() => { setAvailable(typeof window.cortexOpenbot?.askAboutBot === 'function'); }, []);
  return available ? (botId: string) => { void window.cortexOpenbot?.askAboutBot?.(botId); } : null;
}


function uptimeOf(startedAt?: string): string {
  if (!startedAt) return '';
  const seconds = Math.max(0, Math.round((Date.now() - new Date(startedAt).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  return `${Math.round(seconds / 3600)}h ago`;
}

export default function OpenbotApp() {
  const [config, setConfig] = useState<ConfigView | null>(null);
  const [health, setHealth] = useState<{ status: string; docker: boolean } | null>(null);
  const [computers, setComputers] = useState<Computer[]>([]);
  /**
   * Land where the caller asked.
   *
   * The App Store's gear opens this page for one reason — to reach the
   * settings the full OpenBot app does not replace — so arriving on the bots
   * list would make that button feel broken. Read once, from the URL, because
   * the window is opened fresh at it.
   */
  const [view, setView] = useState<Tab>(() => {
    if (typeof window === 'undefined') return 'bots';
    const asked = new URLSearchParams(window.location.search).get('view');
    return TABS.some((tab) => tab === asked) ? asked as Tab : 'bots';
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [stackOp, setStackOp] = useState<OpStatus | null>(null);
  // Null until the first probe answers; see the branch below.
  const [setupOpen, setSetupOpen] = useState<boolean | null>(null);
  const askAboutBot = useAskAboutBot();

  const running = useMemo(() => computers.filter((one) => one.status === 'running'), [computers]);
  const listed = useMemo(
    () => computers.filter((one) => one.botId.toLowerCase().includes(search.trim().toLowerCase())),
    [computers, search],
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const body = await api<{ config: ConfigView; health: typeof health; computers: Computer[] }>(
        '/api/openbot/bots',
      );
      setConfig(body.config);
      setHealth(body.health);
      setComputers(body.computers ?? []);
      setProblem(null);
    } catch (caught) {
      // The supervisor not answering IS the answer: leaving the last good
      // health behind left the power toggle reading "Running — click to stop"
      // over a banner saying the supervisor was unreachable, so the one
      // control that could have fixed it was sending `stack-down` to an
      // already-stopped stack and appearing to do nothing.
      setHealth(null);
      setComputers([]);
      setProblem(caught instanceof Error ? caught.message : 'Could not reach OpenBot');
      /*
       * WHICH PRODUCT THIS IS DOES NOT DEPEND ON THE SUPERVISOR.
       *
       * `/api/openbot/bots` answers with the config AND the bot roster, and it
       * fails as a unit — a missing supervisor token takes the configuration
       * down with it. That left `config` null, so the first-run question and
       * Copilot's setup, neither of which needs a supervisor, could not be
       * shown: a fresh deployment got an error banner over the other product's
       * dashboard instead of being asked anything. Caught by the E2E, not by
       * reading the code.
       */
      try {
        const body = await api<{ config: ConfigView }>('/api/appstore/openbot-config');
        setConfig(body.config);
      } catch {
        // Cortex itself is unreachable. The banner above is the honest report.
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  /*
   * WHETHER THE FULL OPENBOT IS ANSWERING, NOT WHETHER IT HAS KEYS.
   *
   * The first version of this branched on `intelligence.available`, which is
   * only "the keys are saved". Signing in flips that true at step one of two —
   * so on the next load, somebody who had connected but not yet built the app
   * was put back in front of Cortex's dashboard. Exactly the complaint this
   * screen was built to fix, one step further along.
   *
   * The real question is whether the thing they chose exists yet, and only the
   * server can ask it: the app listens on its own origin, and a browser cannot
   * tell "refused" from "blocked". Asked once per mount, because it decides
   * which screen this is and a screen that changes underneath somebody is
   * worse than one that is a second stale.
   */
  useEffect(() => {
    // Still loading. Deciding anything here latches a decision taken before
    // there was anything to decide from — which is what made this branch never
    // fire: `false` was recorded while `config` was null, and the real config
    // arriving found the question already answered.
    if (!config) return;
    /*
      Back to unasked, not to false.
      `false` is a latched answer, and the answer to "does this deployment need
      Copilot's setup" cannot be given while the deployment is not Copilot yet.
      Recording it during the first-run question meant that choosing Copilot a
      second later found the question already settled — and the setup screen
      never appeared.
    */
    if (config.surface !== 'copilot') {
      setSetupOpen(null);
      return;
    }
    if (setupOpen !== null) return;
    void api<{ running: boolean }>('/api/appstore/openbot-config', {
      method: 'POST',
      body: JSON.stringify({ action: 'app-health' }),
    })
      .then((body) => setSetupOpen(!body.running))
      // Unreachable is not running, and guessing "running" here would land
      // somebody on the dashboard with no way to finish.
      .catch(() => setSetupOpen(true));
  }, [config, setupOpen]);

  // Stop/start the whole stack — every bot's computer and the supervisor —
  // from wherever the person actually is when they need it, not just a
  // button buried on the Bots tab: this is what fixes the "supervisor is not
  // answering" banner above, so it lives right next to it.
  const runStack = useCallback(async (action: 'stack-down' | 'stack-up') => {
    try {
      const body = await api<{ status: OpStatus }>('/api/appstore/openbot-config', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setStackOp(body.status);
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : 'That did not start');
    }
  }, []);

  useEffect(() => {
    if (!stackOp || stackOp.state !== 'running') return;
    const timer = setInterval(async () => {
      try {
        const body = await api<{ status: OpStatus }>('/api/appstore/openbot-config', {
          method: 'POST',
          body: JSON.stringify({ action: 'op-status' }),
        });
        setStackOp(body.status);
        if (body.status.state !== 'running') await refresh();
      } catch {
        // The next tick is seconds away.
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [stackOp, refresh]);

  const stackBusy = stackOp?.state === 'running';
  // Whether there is anything to stop. The supervisor answering is what "up"
  // means here — a bot's own computer starts on demand either way, so it is
  // not what this toggle is asking about.
  const stackUp = health != null;

  if (config && !config.installed) {
    return (
      /*
        `w-full` is load-bearing, the same way it is on the settings page:
        Cortex's own body is `display: flex`, so without it this is a flex item
        that shrinks to its text — `mx-auto` centres nothing, and the box's own
        right edge shows up as a stray rule down the middle of an empty window.
        The dashboard below never showed it because it carries its own
        full-height flex layout.
      */
      <div className="openbot-root flex min-h-screen w-full flex-col items-center justify-center">
        <PageShell
          description="Install it from the Cortex App Store. It needs Docker, and builds its bot image the first time it runs."
          title="OpenBot is not installed"
        >
          {null}
        </PageShell>
      </div>
    );
  }

  const openBot = (botId: string) => {
    setSelected(botId);
    setView('screen');
  };

  /*
   * Nobody has been asked which product this is yet.
   *
   * Ahead of the sidebar because the answer decides what this window even is,
   * and a roster of bots behind a question about the roster of bots is a
   * screen that invites answering by clicking past it. `config` being null is
   * a different state — that is the first load, and it renders nothing rather
   * than flashing this at somebody who chose months ago.
   */
  if (config && config.surface === null) {
    return (
      <div className="openbot-root flex h-screen w-full overflow-y-auto">
        <FirstRun config={config} onChosen={refresh} />
      </div>
    );
  }

  /*
   * CHOSE COPILOT, AND IT IS NOT RUNNING YET.
   *
   * The window opens the full app only once it answers, so until the sign-in
   * and the build are done this route is what loads. Showing Cortex's
   * dashboard here — which is what it used to do — put somebody who had just
   * chosen one product in front of the other one, with nothing saying why.
   *
   * So this route becomes that product's setup until that product exists.
   *
   * THE DECISION IS HELD, NOT RE-DERIVED. The probe above answers once per
   * mount; re-running it would flip this screen away the moment the build
   * finishes, taking the "Ready — open it" moment with it. It is released only
   * when the person leaves on purpose: into the app, or by switching to Cortex
   * (which changes `surface` and fails the test).
   */
  if (config && config.surface === 'copilot' && setupOpen === true) {
    return (
      <div className="openbot-root flex h-screen w-full overflow-y-auto">
        <CopilotSetup config={config} onChanged={refresh} />
      </div>
    );
  }

  return (
    /*
     * Sidebar and stage, which is the shape OpenBot's own app uses. The list on
     * the left is the thing you navigate by — a bot, like a channel, is the
     * subject — and everything that is about the machine rather than about one
     * bot sits at the bottom of it, out of the way.
     */
    <div className="openbot-root flex h-screen overflow-hidden">
      <aside className="flex w-[340px] shrink-0 flex-col border-border border-r bg-sidebar">
        {/* h-12 and p-2 are upstream's SidebarHeader; the brand is their exact type scale. */}
        <div className="flex h-12 shrink-0 flex-row items-center gap-1.5 p-2">
          <span className="px-2 font-semibold text-[14px] tracking-tighter">OpenBot</span>
          <span
            className="text-muted-foreground text-xs"
            title={health ? `${running.length} of ${config?.containerCap ?? 5} bots running` : 'Not connected'}
          >
            {health ? `${running.length}/${config?.containerCap ?? 5}` : 'offline'}
          </span>
          <Button
            aria-label={stackUp ? 'Stop OpenBot' : 'Start OpenBot'}
            className={cn(
              'ml-auto',
              stackUp
                ? 'bg-success/15 text-success hover:bg-success/25'
                : 'bg-muted/40 text-muted-foreground hover:bg-muted/60',
            )}
            disabled={stackBusy}
            onClick={() => void runStack(stackUp ? 'stack-down' : 'stack-up')}
            size="icon-sm"
            // Starting waits for the supervisor to answer /health and can take
            // the better part of a minute. With no progress shown anywhere
            // else, a disabled button alone reads as a click that did nothing.
            title={
              stackBusy
                ? `${stackOp?.phase ?? 'Working'}… ${stackOp?.progress ?? 0}%`
                : stackUp
                  ? 'Running — click to stop OpenBot'
                  : 'Stopped — click to start OpenBot'
            }
            variant="ghost"
          >
            {stackBusy ? <IconRefresh className="animate-spin" /> : <IconPower />}
          </Button>
          {stackOp?.state === 'error' ? (
            <span className="text-destructive text-xs" title={stackOp.error ?? undefined}>failed</span>
          ) : null}
          <Button
            aria-label="Start a bot"
            onClick={() => { setSelected(null); setView('bots'); }}
            size="icon-sm"
            variant="ghost"
          >
            <IconPlus />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex flex-col gap-px p-2">
            <InputGroup className="h-9 rounded-lg bg-background text-sm">
              <InputGroupInput
                aria-label="Search bots"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search..."
                value={search}
              />
              <InputGroupAddon>
                <IconSearch />
              </InputGroupAddon>
            </InputGroup>
            <div className="h-2 w-full" />
            {/*
              Two different nothings, and upstream is right that saying the
              wrong one is alarming: a roster nobody has started yet needs
              telling how, and a roster that simply does not match the box has
              to quote the box back. Told "no bots yet" while holding a typo, a
              person reads their bots as gone.
            */}
            {listed.length === 0 ? (
              <div className="py-4">
                <Empty className="min-h-[40dvh] border border-dashed">
                  <EmptyHeader>
                    <EmptyTitle>
                      {computers.length === 0 ? "You don't have bots yet" : 'No bots match your search'}
                    </EmptyTitle>
                    <EmptyDescription className="text-pretty">
                      {computers.length === 0
                        ? 'Start one and it appears here, with its own browser and its own files.'
                        : `Nothing here is named “${search.trim()}”.`}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </div>
            ) : (
              listed.map((computer) => (
                /*
                 * Upstream's roster row, class for class: a 32px avatar, the
                 * name at 14px against a 12px timestamp, and one line of what
                 * the row is about underneath. `content-visibility` is theirs
                 * too — an off-screen row costs nothing to keep in the list.
                 */
                <button
                  className={cn(
                    'flex w-full flex-row items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-foreground/5',
                    '[content-visibility:auto] [contain-intrinsic-size:auto_3.25rem]',
                    selected === computer.botId ? 'bg-foreground/5' : '',
                  )}
                  key={computer.botId}
                  onClick={() => openBot(computer.botId)}
                  type="button"
                >
                  <AbstractAvatar name={computer.botId} seed={computer.botId} size={32} />
                  <span className="min-w-0 flex-1 flex-col">
                    <span className="flex flex-row items-center justify-between gap-2">
                      <span className="truncate text-[14px] tracking-[-1%]">{computer.botId}</span>
                      <span className="shrink-0 text-[12px] text-muted-foreground/70">
                        {computer.status === 'running' ? uptimeOf(computer.startedAt) : 'stopped'}
                      </span>
                    </span>
                    <span className="mt-px flex h-4 items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground leading-4">
                        {computer.status === 'running'
                          ? `Its own browser, files and logins · port ${computer.port ?? '—'}`
                          : 'Not running'}
                      </span>
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="flex flex-col gap-px border-border border-t p-2">
          {([
            { id: 'bots' as const, label: 'All bots', icon: IconRobot },
            { id: 'activity' as const, label: 'Activity', icon: IconActivity },
            { id: 'boundaries' as const, label: 'Boundaries', icon: IconShieldLock },
          ]).map(({ id, label, icon: Icon }) => (
            /*
             * Upstream's footer row: 40px tall, the icon centred in a 28px box
             * so it lines up with the avatars above it, and the same
             * `foreground/5` wash for hover and for the row you are on.
             */
            <Button
              key={id}
              aria-pressed={view === id}
              className={cn('h-10 w-full justify-start gap-2 px-2 hover:bg-foreground/5', view === id ? 'bg-foreground/5' : '')}
              onClick={() => setView(id)}
              variant="ghost"
            >
              <span className="flex size-[28px] items-center justify-center">
                <Icon />
              </span>
              <span className="text-sm tracking-tight">{label}</span>
            </Button>
          ))}
          {/*
            A link, not a tab: settings is its own route now, because turning
            the full OpenBot app on takes this window — and every tab in it.
          */}
          <Button
            className="h-10 w-full justify-start gap-2 px-2 hover:bg-foreground/5"
            onClick={() => { window.location.href = '/openbot/settings'; }}
            variant="ghost"
          >
            <span className="flex size-[28px] items-center justify-center">
              <IconSettings />
            </span>
            <span className="text-sm tracking-tight">Settings</span>
          </Button>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto">
        {problem ? (
          <div className="mx-auto w-full max-w-5xl px-4 pt-4">
            <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm" role="alert">
              {problem}
            </p>
          </div>
        ) : null}

        {/*
          SET UP FOR COPILOT, AND STILL LOOKING AT THIS.
          Different from the setup case above: everything is configured, so the
          only reason this route loaded is that the app was not answering when
          the window opened — it was stopped, or the gear brought them here.
          One button covers both, because it re-checks and reports.
        */}
        {config?.surface === 'copilot' && config.intelligence.available ? (
          <div className="mx-auto w-full max-w-5xl px-4 pt-4">
            <EnterAppBar />
          </div>
        ) : null}

        {view === 'bots' && (
          <BotsPage
            askAboutBot={askAboutBot}
            computers={computers}
            config={config}
            onChanged={refresh}
            onWatch={openBot}
            refreshing={refreshing}
          />
        )}
        {view === 'screen' && selected && (
          <BotStage askAboutBot={askAboutBot} botId={selected} />
        )}
        {view === 'activity' && <ActivityPage botId={selected} />}
        {view === 'boundaries' && <BoundariesPage />}
      </main>
    </div>
  );
}

/**
 * One bot's stage: what it is looking at, and what is in its workspace.
 *
 * Two tabs rather than two sidebar entries, because both are about the bot you
 * already picked. Which bot is the sidebar's job; this is only ever about that
 * one.
 */
function BotStage({ botId, askAboutBot }: { botId: string; askAboutBot: ((botId: string) => void) | null }) {
  const [pane, setPane] = useState<'screen' | 'workspace' | 'activity'>('screen');

  return (
    <>
      <div className="flex items-center gap-1 border-border border-b px-4 py-2">
        <span className="mr-1.5 flex items-center">
          <AbstractAvatar name={botId} seed={botId} size={24} />
        </span>
        <span className="mr-3 font-medium text-sm">{botId}</span>
        {([
          { id: 'screen' as const, label: 'Live screen', icon: IconDeviceDesktop },
          { id: 'workspace' as const, label: 'Workspace', icon: IconFolder },
          { id: 'activity' as const, label: 'Activity', icon: IconActivity },
        ]).map(({ id, label, icon: Icon }) => (
          <Button
            key={id}
            aria-pressed={pane === id}
            className={pane === id ? 'bg-foreground/5' : undefined}
            onClick={() => setPane(id)}
            size="sm"
            variant="ghost"
          >
            <Icon /> {label}
          </Button>
        ))}
      </div>
      {pane === 'screen' && <ScreenPage askAboutBot={askAboutBot} botId={botId} />}
      {pane === 'workspace' && <WorkspacePage botId={botId} />}
      {pane === 'activity' && <ActivityPage botId={botId} />}
    </>
  );
}

// ── Bots ──────────────────────────────────────────────────────────────────
// Upstream's admin/computers.tsx, with its start form added: their computers
// appear on their own when a bot first opens a page, and here somebody has to
// name the bot they want.

function BotsPage({
  computers,
  config,
  onChanged,
  onWatch,
  askAboutBot,
  refreshing,
}: {
  computers: Computer[];
  config: ConfigView | null;
  onChanged: () => Promise<void>;
  onWatch: (botId: string) => void;
  askAboutBot: ((botId: string) => void) | null;
  refreshing: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [newBotId, setNewBotId] = useState('');

  const run = useCallback(async (botId: string, action: 'ensure' | 'stop' | 'reset') => {
    setBusy(botId);
    setConfirming(null);
    setProblem(null);
    try {
      await api('/api/openbot/bots', { method: 'POST', body: JSON.stringify({ botId, action }) });
      await onChanged();
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : `Could not ${action} that bot`);
    } finally {
      setBusy(null);
    }
  }, [onChanged]);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col p-4 pt-8">
      {/*
        The hero is the shape upstream opens on: what this screen is for, one
        field, and a line saying where what you type will end up. A management
        table as the first thing you see answers a question nobody had yet.
      */}
      <div className="flex flex-col items-center pb-2 text-center">
        <h2 className="text-center font-medium text-muted-foreground text-sm uppercase tracking-tight">OpenBot</h2>
        <h1 className="mt-1.5 text-center font-bold text-2xl tracking-tight">Start a bot</h1>
        <form
          className="mt-8 w-full max-w-2xl"
          onSubmit={(event) => {
            event.preventDefault();
            if (!newBotId.trim()) return;
            void run(newBotId.trim(), 'ensure');
            setNewBotId('');
          }}
        >
          <div className="relative">
            <Input
              aria-label="A name for the bot"
              className="h-24 items-start rounded-xl bg-card px-4 pt-4 pb-12 text-base"
              onChange={(event) => setNewBotId(event.target.value)}
              placeholder="Name it — research-bot, inbox-bot, anything"
              value={newBotId}
            />
            <Button
              aria-label="Start this bot"
              className="absolute right-3 bottom-3"
              disabled={!newBotId.trim() || busy !== null}
              size="icon-sm"
              type="submit"
            >
              <IconPlayerPlay />
            </Button>
          </div>
        </form>
        <p className="mt-2 w-full max-w-2xl text-center text-muted-foreground text-xs">
          Gets its own private browser and its own files, kept separate from your other bots.
          Reusing a name reuses that bot&rsquo;s saved logins.
          {config ? ` Up to ${config.containerCap} can run at the same time.` : ''}
        </p>
      </div>

      {problem ? (
        <p className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm" role="alert">
          {problem}
        </p>
      ) : null}

      <section className="mt-10">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-bold text-lg">Your bots</h2>
          <Button disabled={refreshing} onClick={() => void onChanged()} size="sm" variant="ghost">
            <IconRefresh className={refreshing ? 'animate-spin' : ''} /> Refresh
          </Button>
        </div>
        {computers.length > 0 ? (
          /*
           * Upstream's agent gallery, tile for tile: 144×180, rounded-2xl, one
           * generated avatar drawn far larger than the tile and centred so only
           * its middle shows, with a scrim holding the text readable over it.
           * A bot is a thing you pick, not a row you audit.
           */
          <div className="mt-4 flex flex-row flex-wrap gap-4">
            {computers.map((computer) => (
              <button
                className="relative h-[180px] w-[144px] overflow-hidden rounded-2xl bg-foreground/10 text-left"
                key={computer.botId}
                onClick={() => onWatch(computer.botId)}
                type="button"
              >
                <AbstractCardArt seed={computer.botId} />
                <span className="absolute top-0 left-0 flex h-full w-full flex-col justify-end gap-2 p-3">
                  <span className="line-clamp-1 font-medium text-sm">{computer.botId}</span>
                  <span className="line-clamp-3 text-foreground/80 text-xs">
                    {computer.status === 'running'
                      ? `Running · started ${new Date(computer.startedAt ?? '').toLocaleTimeString()}`
                      : 'Not running'}
                  </span>
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </section>

      <PageSection title="Manage your bots">
        {computers.length === 0 ? (
          <PageEmpty>No bots yet. Start one above and it appears here.</PageEmpty>
        ) : (
          <PageRows>
            {computers.map((computer, index) => (
              <div key={computer.botId}>
                <Item size="sm">
                  <ItemContent>
                    <ItemTitle title={computer.container}>{computer.botId}</ItemTitle>
                    <ItemDescription>
                      {computer.status === 'running'
                        ? `Browser running since ${new Date(computer.startedAt ?? '').toLocaleTimeString()}`
                        : 'No browser running. It starts when the bot next needs it.'}
                      {computer.port ? ` · port ${computer.port}` : ''}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Button disabled={busy === computer.botId} onClick={() => onWatch(computer.botId)} size="sm" variant="outline">
                      Watch
                    </Button>
                    {askAboutBot ? (
                      <Button onClick={() => askAboutBot(computer.botId)} size="sm" variant="outline">
                        Ask
                      </Button>
                    ) : null}
                    <Button
                      disabled={busy === computer.botId || computer.status !== 'running'}
                      onClick={() => void run(computer.botId, 'stop')}
                      size="sm"
                      variant="outline"
                    >
                      {busy === computer.botId ? 'Working…' : 'Stop browser'}
                    </Button>
                    <Button disabled={busy === computer.botId} onClick={() => setConfirming(computer.botId)} size="sm" variant="outline">
                      Reset
                    </Button>
                  </ItemActions>
                </Item>
                {index !== computers.length - 1 && <Separator />}
              </div>
            ))}
          </PageRows>
        )}
      </PageSection>

      {/*
       * A DIALOG RATHER THAN AN INLINE CONFIRM. Resetting signs a bot out of
       * everything it has ever logged into and cannot be undone, and the row it
       * was confirmed on is one of several identical-looking rows. The dialog
       * names the bot, so the sentence somebody agrees to says which computer it
       * destroys. (Upstream's reasoning, kept because it is right.)
       */}
      <Dialog onOpenChange={(open) => { if (!open) setConfirming(null); }} open={confirming !== null}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset {confirming ?? ''}&rsquo;s computer?</DialogTitle>
            <DialogDescription>
              Its profile and its workspace are deleted, so the bot is signed out of every service it
              had logged into and loses every file it made. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setConfirming(null)} size="sm" variant="ghost">Cancel</Button>
            <Button
              disabled={busy === confirming}
              onClick={() => { if (confirming) void run(confirming, 'reset'); }}
              size="sm"
              variant="destructive"
            >
              {busy === confirming ? 'Resetting…' : 'Reset it'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <p className="mt-6 text-muted-foreground text-sm">
        <strong>Stop browser</strong> closes the browser and keeps its logins: the next thing the bot
        does starts it again where it left off. <strong>Reset</strong> deletes the profile and the
        workspace. Both are recorded in Activity. The power button in the sidebar (and the same button
        on a connection error) does the same for every bot at once, plus the supervisor that runs
        them; starting it again brings the supervisor back, and each bot resumes the next time
        something asks for it.
      </p>
    </div>
  );
}

// ── Live screen ───────────────────────────────────────────────────────────

function ScreenPage({ botId, askAboutBot }: { botId: string | null; askAboutBot: ((botId: string) => void) | null }) {
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [control, setControl] = useState<ControlState>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState('');
  const [pageUrl, setPageUrl] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  const driving = control.holder === 'human';
  /*
   * Two ways a bot's screen is legitimately white, and neither looks different
   * from a broken stream.
   *
   * `about:blank` is a browser that has been started and sent nowhere.
   * `chrome-error://chromewebdata/` is Chrome's own error page after a
   * navigation failed — it is where the browser is LEFT sitting, so it survives
   * the failed request that caused it and shows up later as a URL that means
   * nothing to anybody. Reported as what happened rather than printed raw.
   */
  const failed = pageUrl?.startsWith('chrome-error:') === true;
  const blank = !pageUrl || pageUrl === 'about:blank' || failed;
  // /api/openbot/stream awaits the supervisor actually starting this bot's
  // container before it answers — a cold one takes a few real seconds. Until
  // it does, `pageUrl` being empty means "not asked yet", not "confirmed
  // blank", and showing the blank-page card during that wait read as the
  // stream being broken rather than starting.
  const starting = botId !== null && streamUrl === null && !problem;

  useEffect(() => {
    setStreamUrl(null);
    if (!botId) return;
    let cancelled = false;
    void api<{ url: string }>('/api/openbot/stream', { method: 'POST', body: JSON.stringify({ botId }) })
      .then((body) => { if (!cancelled) setStreamUrl(body.url); })
      .catch((caught) => { if (!cancelled) setProblem(caught instanceof Error ? caught.message : 'Could not open the live screen'); });
    return () => { cancelled = true; };
  }, [botId]);

  // Where the bot actually is. `read` rather than `snapshot`: the latter stamps
  // every element on the page and would invalidate refs the bot is holding.
  const readPage = useCallback(async () => {
    if (!botId) return;
    try {
      const body = await api<{ ok: boolean; result: { url?: string } }>('/api/openbot/act', {
        method: 'POST',
        body: JSON.stringify({ botId, action: 'read', input: {} }),
      });
      setPageUrl(typeof body.result?.url === 'string' ? body.result.url : null);
    } catch {
      // Not worth surfacing: the address bar simply shows nothing.
    }
  }, [botId]);

  useEffect(() => { setPageUrl(null); void readPage(); }, [readPage]);

  /**
   * Open a page.
   *
   * This is the one thing the dashboard could not do, and its absence is what
   * made a fresh bot look broken: `about:blank`, no way to leave it, and the
   * only route to a page was asking a session to call the MCP tool.
   *
   * Navigation goes through the gateway like every other action, so it is
   * policed and recorded. It is also refused outright while a person holds the
   * wheel — the computer will not let a bot act then — so the wheel is handed
   * back for the navigation and taken again afterwards, and both handovers land
   * in the trail rather than happening invisibly.
   */
  const open = useCallback(async (raw: string) => {
    if (!botId) return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    // A bare host is what people type. Without this it fails as an invalid URL.
    const target = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
    setOpening(true);
    setProblem(null);
    const hadWheel = driving;
    try {
      if (hadWheel) {
        setControl(await api<ControlState>('/api/openbot/control', {
          method: 'POST',
          body: JSON.stringify({ botId, action: 'release' }),
        }));
      }
      const body = await api<{ ok: boolean; result: { url?: string; title?: string; error?: string } }>(
        '/api/openbot/act',
        { method: 'POST', body: JSON.stringify({ botId, action: 'navigate', input: { url: target } }) },
      );
      setPageUrl(typeof body.result?.url === 'string' ? body.result.url : target);
      setAddress('');
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : 'That page could not be opened');
    } finally {
      if (hadWheel) {
        try {
          setControl(await api<ControlState>('/api/openbot/control', {
            method: 'POST',
            body: JSON.stringify({ botId, action: 'take' }),
          }));
        } catch {
          // Leaving the wheel with the bot is the safe end of this: the person
          // can take it again, and pretending they still hold it would be worse.
        }
      }
      setOpening(false);
    }
  }, [botId, driving]);

  // Who has the wheel is polled alongside the screen so a bot asking for help
  // appears without the person having to reload anything.
  useEffect(() => {
    if (!botId) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const body = await api<ControlState>(`/api/openbot/control?botId=${encodeURIComponent(botId)}`);
        if (!cancelled) setControl(body ?? {});
      } catch {
        // A poll that fails is not worth surfacing; the next one is seconds away.
      }
    };
    void poll();
    const timer = setInterval(poll, 2000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [botId]);

  const command = useCallback(async (action: 'take' | 'release' | 'secret', value?: string) => {
    if (!botId) return;
    setBusy(true);
    setProblem(null);
    try {
      setControl(await api<ControlState>('/api/openbot/control', {
        method: 'POST',
        body: JSON.stringify({ botId, action, value }),
      }));
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : 'That did not work');
    } finally {
      setBusy(false);
    }
  }, [botId]);

  if (!botId) {
    return <PageShell title="Live screen" width="wide"><PageEmpty>Start a bot first.</PageEmpty></PageShell>;
  }

  return (
    <PageShell
      action={
        <div className="flex gap-2">
          {askAboutBot ? (
            <Button onClick={() => askAboutBot(botId)} size="sm" variant="outline">Chat</Button>
          ) : null}
          {driving ? (
            <Button disabled={busy} onClick={() => void command('release')} size="sm" variant="outline">Give back control</Button>
          ) : (
            <Button disabled={busy} onClick={() => void command('take')} size="sm">Take control</Button>
          )}
        </div>
      }
      description={
        driving
          ? "You're in control: click and type on the screen below. The bot's own actions are refused until you give control back — they are not queued up to run afterwards. Opening a page takes control for a moment and gives it back."
          : `What ${botId} is looking at, live. Frames only: nothing on the page it opened runs in this window.`
      }
      title={botId}
      width="wide"
    >
      {control.requested ? (
        <p className="mt-4 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          This bot asked for help{control.reason ? `: ${control.reason}` : '.'}
        </p>
      ) : null}

      {control.secretWanted ? (
        <form
          className="mt-4 rounded-md border border-border bg-card p-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!secret) return;
            void command('secret', secret);
            setSecret('');
          }}
        >
          <label className="text-sm" htmlFor="openbot-secret">
            This bot needs {control.secretWanted}. It goes straight to the page — only its length is recorded.
          </label>
          <div className="mt-2 flex gap-2">
            <Input
              autoComplete="off"
              className="min-w-0 flex-1"
              id="openbot-secret"
              onChange={(event) => setSecret(event.target.value)}
              type="password"
              value={secret}
            />
            <Button disabled={busy || !secret} size="sm" type="submit">Send</Button>
          </div>
        </form>
      ) : null}

      {problem ? (
        <p className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm" role="alert">
          {problem}
        </p>
      ) : null}

      <form
        className="mt-4 flex gap-2"
        onSubmit={(event) => { event.preventDefault(); void open(address); }}
      >
        <Input
          aria-label="Open a page in this bot's browser"
          className="min-w-0 flex-1 font-mono text-xs"
          onChange={(event) => setAddress(event.target.value)}
          // Enter is handled outright rather than left to the form's implicit
          // submission. Measured here: the keydown arrives unprevented, the
          // submit button is enabled, and no submit event fires — the same
          // Enter-needs-more-than-a-key-name problem upstream documents in
          // live-screen.tsx. An address bar where Enter does nothing is broken
          // whatever the cause, and this is what upstream's own rule input does.
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            void open(address);
          }}
          // Never the raw `chrome-error:` URL: it is not somewhere to go back to.
          placeholder={blank ? 'Type a site — example.com' : pageUrl ?? ''}
          value={address}
        />
        <Button disabled={opening || !address.trim()} size="sm" type="submit">
          {opening ? 'Opening…' : 'Open'}
        </Button>
      </form>
      {!blank ? (
        <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">{pageUrl}</p>
      ) : null}

      <div className={`relative mt-3 overflow-hidden rounded-lg border bg-black ${driving ? 'border-ring' : 'border-border'}`}>
        <LiveScreen computerId={botId} driving={driving} onProblem={setProblem} streamUrl={streamUrl} />
        {starting ? (
          <div className="absolute inset-0 flex items-center justify-center bg-background p-6">
            <div className="flex flex-col items-center gap-2 text-center">
              <IconRefresh className="animate-spin text-muted-foreground" />
              <p className="font-medium text-sm">Starting {botId}&rsquo;s browser…</p>
              <p className="max-w-xs text-muted-foreground text-xs">
                A cold container takes a few seconds. This connects the moment it answers.
              </p>
            </div>
          </div>
        ) : blank ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            {/*
              On its own scrim, because what is behind it is a BLANK PAGE — a
              white one. The first version put foreground-coloured text straight
              onto that, so in the dark theme the heading was white on white and
              only the muted line below it could be read.
            */}
            <div className="max-w-sm rounded-xl border border-border bg-popover/95 p-4 text-center text-popover-foreground shadow-lg">
              {failed ? (
                <>
                  <p className="font-medium text-sm">That page did not load.</p>
                  <p className="mt-1 text-muted-foreground text-xs">
                    The browser is sitting on its own error page. Check the address, or whether this
                    bot can reach that site at all — it browses from its own private machine, so a
                    site only your VPN can see is not one it can open. Try another address above.
                  </p>
                </>
              ) : (
                <>
                  <p className="font-medium text-sm">This bot has not opened a page yet.</p>
                  <p className="mt-1 text-muted-foreground text-xs">
                    The white is a blank browser, not a broken stream. Type a site above, or ask a
                    Cortex session to drive it — it has the same tools through the OpenBot MCP.
                  </p>
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}

// ── Workspace ─────────────────────────────────────────────────────────────

/**
 * One entry from the computer's file listing. `list_files` is not a
 * one-level directory read — it walks the whole subtree in a single call (see
 * `walk()` in agent-computer's workspace.ts) and hands back every file and
 * folder underneath, flattened, each with its full path from the workspace
 * root. Rendering that flat array as though it were one folder's immediate
 * children is what made a nested file look like a sibling of the folder
 * holding it; the fix is to actually rebuild the tree the listing already
 * describes, not to fetch differently.
 */
interface WorkspaceEntry {
  path: string;
  type?: string;
  size?: number;
}

interface WorkspaceNodeMeta {
  [key: string]: string | number | boolean | undefined;
  path: string;
  isDir: boolean;
  size?: number;
}

interface FileTreeNode {
  name: string;
  children?: FileTreeNode[];
  metadata?: WorkspaceNodeMeta;
}

function buildFileTree(entries: WorkspaceEntry[]): FileTreeNode {
  const root: FileTreeNode = { name: '/workspace', children: [] };
  const dirs = new Map<string, FileTreeNode>([['', root]]);

  const ensureDir = (relPath: string): FileTreeNode => {
    const existing = dirs.get(relPath);
    if (existing) return existing;
    const slash = relPath.lastIndexOf('/');
    const parentPath = slash === -1 ? '' : relPath.slice(0, slash);
    const name = slash === -1 ? relPath : relPath.slice(slash + 1);
    const parent = ensureDir(parentPath);
    const node: FileTreeNode = { name, children: [], metadata: { path: relPath, isDir: true } };
    parent.children?.push(node);
    dirs.set(relPath, node);
    return node;
  };

  // Shortest paths first, so a directory is always created before anything
  // the listing says lives inside it, whatever order the entries arrived in.
  const sorted = [...entries].sort((a, b) => a.path.length - b.path.length);
  for (const entry of sorted) {
    if (!entry.path) continue;
    if (entry.type === 'directory') {
      ensureDir(entry.path).metadata = { path: entry.path, isDir: true };
      continue;
    }
    const slash = entry.path.lastIndexOf('/');
    const parentPath = slash === -1 ? '' : entry.path.slice(0, slash);
    const name = slash === -1 ? entry.path : entry.path.slice(slash + 1);
    ensureDir(parentPath).children?.push({
      name,
      metadata: { path: entry.path, isDir: false, size: entry.size },
    });
  }
  return root;
}

/** Some Electron/Chromium builds only honour a synthetic click on an anchor already in the DOM. */
function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function WorkspaceNode({ element, isBranch, isExpanded, getNodeProps, level, onRead, onDownload }: INodeRendererProps & {
  onRead: (path: string) => void;
  onDownload: (path: string) => void;
}) {
  const meta = element.metadata as WorkspaceNodeMeta | undefined;
  const { className, ...nodeProps } = getNodeProps();
  return (
    <div
      {...nodeProps}
      className={cn(className, 'flex items-center gap-2 rounded-md py-2 pr-3 text-sm hover:bg-accent/50')}
      style={{ paddingLeft: `${(level - 1) * 20 + 10}px` }}
    >
      <span className="w-3 shrink-0 text-center text-[10px] text-muted-foreground">
        {isBranch ? (isExpanded ? '▾' : '▸') : ''}
      </span>
      <span>{isBranch ? '📁' : '📄'}</span>
      <span className="flex-1 truncate">{element.name}</span>
      {meta && !meta.isDir && meta.size !== undefined ? (
        <span className="shrink-0 text-xs text-muted-foreground">{meta.size} bytes</span>
      ) : null}
      {meta && !meta.isDir ? (
        <span className="flex gap-1" onClick={(event) => event.stopPropagation()}>
          <Button onClick={() => onRead(meta.path)} size="sm" variant="outline">Read</Button>
          <Button onClick={() => onDownload(meta.path)} size="sm" variant="outline">Download</Button>
        </span>
      ) : null}
    </div>
  );
}

function WorkspacePage({ botId }: { botId: string | null }) {
  const [entries, setEntries] = useState<WorkspaceEntry[]>([]);
  const [file, setFile] = useState<{ path: string; content: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [zipping, setZipping] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const act = useCallback(async (action: 'list_files' | 'read_file', input: Record<string, unknown>) => {
    const body = await api<{ ok: boolean; result: Record<string, unknown>; decision?: { reason?: string } }>(
      '/api/openbot/act',
      { method: 'POST', body: JSON.stringify({ botId, action, input }) },
    );
    return body.result;
  }, [botId]);

  const load = useCallback(async () => {
    if (!botId) return;
    setRefreshing(true);
    setProblem(null);
    try {
      const result = await act('list_files', { path: '' });
      setEntries(Array.isArray(result.entries) ? (result.entries as WorkspaceEntry[]) : []);
      if (result.truncated === true) {
        setProblem('The workspace has more files than a single listing shows — some may be missing below.');
      }
      // Not `setFile(null)`: this also runs on the background poll below, and
      // closing whatever the user is reading every few seconds would be worse
      // than a stale preview.
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : 'Could not list the workspace');
    } finally {
      setRefreshing(false);
    }
  }, [botId, act]);

  const openFile = useCallback((relPath: string) => {
    void act('read_file', { path: relPath })
      .then((result) => setFile({ path: relPath, content: String(result.content ?? '') }))
      .catch((caught) => setProblem(caught instanceof Error ? caught.message : 'Could not read that file'));
  }, [act]);

  const download = useCallback((relPath: string) => {
    void act('read_file', { path: relPath })
      .then((result) => triggerDownload(
        new Blob([String(result.content ?? '')], { type: 'text/plain;charset=utf-8' }),
        relPath.split('/').pop() || relPath,
      ))
      .catch((caught) => setProblem(caught instanceof Error ? caught.message : 'Could not download that file'));
  }, [act]);

  const downloadZip = useCallback(async () => {
    if (!botId) return;
    setProblem(null);
    setZipping(true);
    try {
      const files = entries.filter((entry) => entry.type !== 'directory' && entry.path);
      if (files.length === 0) {
        setProblem('The workspace is empty — nothing to zip.');
        return;
      }
      let truncated = false;
      const zipped: { path: string; content: string }[] = [];
      for (const entry of files) {
        const result = await act('read_file', { path: entry.path });
        zipped.push({ path: entry.path, content: String(result.content ?? '') });
        if (result.truncated === true) truncated = true;
      }
      const { buildZip } = await import('./lib/zip');
      triggerDownload(buildZip(zipped), `${botId}-workspace.zip`);
      if (truncated) {
        setProblem('Some files were larger than a single read can fetch — the zip may be missing some content.');
      }
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : 'Could not build the zip');
    } finally {
      setZipping(false);
    }
  }, [botId, act, entries]);

  useEffect(() => { void load(); }, [load]);

  const treeData = useMemo(() => flattenTree(buildFileTree(entries)), [entries]);

  if (!botId) {
    return <PageShell title="Workspace" width="wide"><PageEmpty>Start a bot first.</PageEmpty></PageShell>;
  }

  return (
    <PageShell
      description="Files this bot made, saved in its own private folder. They survive stopping and starting the bot, and are deleted by a reset."
      title="Workspace"
      width="wide"
    >
      <div className="mt-4 flex flex-wrap gap-2">
        <Button disabled={refreshing} onClick={() => void load()} size="sm" variant="ghost">
          <IconRefresh className={refreshing ? 'animate-spin' : ''} /> Reload
        </Button>
        <Button disabled={zipping} onClick={() => void downloadZip()} size="sm" variant="outline">
          {zipping ? 'Zipping…' : 'Download workspace as .zip'}
        </Button>
      </div>

      {problem ? (
        <p className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm" role="alert">{problem}</p>
      ) : null}

      <PageSection title="/workspace">
        {entries.length === 0 ? (
          <PageEmpty>Empty.</PageEmpty>
        ) : (
          <TreeView
            className="mt-3 flex flex-col gap-0.5 rounded-lg border border-border bg-card p-2"
            data={treeData}
            nodeRenderer={(props) => <WorkspaceNode {...props} onDownload={download} onRead={openFile} />}
          />
        )}
      </PageSection>

      {file ? (
        <PageSection title={file.path}>
          <Button
            className="mt-2"
            onClick={() => triggerDownload(
              new Blob([file.content], { type: 'text/plain;charset=utf-8' }),
              file.path.split('/').pop() || file.path,
            )}
            size="sm"
            variant="outline"
          >
            Download
          </Button>
          <pre className="mt-3 max-h-96 overflow-auto rounded-lg border border-border bg-card p-3 font-mono text-xs whitespace-pre-wrap break-words">
            {file.content}
          </pre>
        </PageSection>
      ) : null}
    </PageShell>
  );
}

// ── Activity ──────────────────────────────────────────────────────────────

/** An audit row as the ported activity log wants to draw it. */
function toEntry(row: AuditRow, index: number): ActivityEntry {
  const kind: ActivityKind =
    row.tool === 'computer_exec' ? 'command'
    : row.tool === 'computer_read_file' ? 'read_file'
    : row.tool === 'computer_write_file' ? 'write_file'
    : row.tool === 'computer_list_files' ? 'list_files'
    : 'browser';
  const subject = row.command || row.path || row.host || row.tool || row.event;
  return {
    id: `${row.at}-${index}`,
    at: new Date(row.at).getTime(),
    kind,
    subject: `${row.botId} · ${subject}`,
    output: row.detail || (row.event === 'action.allowed' ? '' : row.event),
    refused: row.event === 'action.refused',
    rule: row.matched ?? (row.source === 'default' ? 'no rule matched' : null),
  };
}

function ActivityPage({ botId }: { botId: string | null }) {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [everyBot, setEveryBot] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const query = everyBot || !botId ? '' : `?botId=${encodeURIComponent(botId)}`;
      try {
        const body = await api<{ rows: AuditRow[] }>(`/api/openbot/audit${query}`);
        if (!cancelled) setRows(body.rows ?? []);
      } catch {
        // The next poll is seconds away.
      }
    };
    void load();
    const timer = setInterval(load, 4000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [everyBot, botId]);

  return (
    <PageShell
      action={
        <Button onClick={() => setEveryBot((value) => !value)} size="sm" variant="outline">
          {everyBot ? 'Every bot' : `Only ${botId}`}
        </Button>
      }
      description="Every action a bot took or was refused, recorded before it ran. This is the trail on disk, not a view of this session, so it is still here after a reload."
      title="Activity"
      width="wide"
    >
      <div className="mt-4">
        <ActivityLog entries={rows.map(toEntry)} />
      </div>
    </PageShell>
  );
}

// ── Boundaries ────────────────────────────────────────────────────────────
// Upstream's admin/boundaries.tsx, presets and all. The costs beside each
// preset are theirs and are the most useful thing on the page: a rule that
// stops one thing and quietly stops three others is how a policy gets
// abandoned.

const PRESETS: { label: string; rule: string; cost?: string }[] = [
  {
    label: 'Never submit a form',
    rule: '(intent == "activate" && contains(element.name, "submit")) || ((tool.name == "computer_key" || tool.name == "computer_type") && key == "Enter")',
    cost: 'Also stops the bot pressing Enter for anything else, because a form submits from Enter in any of its fields.',
  },
  {
    label: 'Never type into a password field',
    rule: 'intent == "type" && contains(element.name, "password")',
    cost: 'A password box the page labels something else is not covered; the rule matches the label.',
  },
  {
    label: 'Stay off social media',
    rule: 'intent == "navigate" && (contains(page.host, "facebook.com") || contains(page.host, "x.com"))',
    cost: 'Only the two hosts named. A link that redirects there from somewhere else is allowed.',
  },
  {
    label: 'No shell',
    rule: 'intent == "run_command"',
    cost: 'The bot can still read and write files in its workspace; only running commands is refused.',
  },
];

function BoundariesPage() {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    void api<{ policy: Policy }>('/api/openbot/policy')
      .then((body) => setPolicy(body.policy))
      .catch((caught) => setProblem(caught instanceof Error ? caught.message : 'The policy could not be read'));
  }, []);

  const save = useCallback(async (next: Policy) => {
    setSaved(false);
    setProblem(null);
    setSaving(true);
    try {
      const body = await api<{ policy: Policy }>('/api/openbot/policy', { method: 'PUT', body: JSON.stringify(next) });
      setPolicy(body.policy);
      setSaved(true);
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : 'That policy could not be saved');
    } finally {
      setSaving(false);
    }
  }, []);

  /* Nothing until the policy is known: a rule list that guesses is worse than a blank. */
  if (!policy) {
    return (
      <PageShell title="Boundaries">
        {problem ? <p className="mt-4 text-destructive text-sm" role="alert">{problem}</p> : null}
      </PageShell>
    );
  }

  const addRule = (rule: string) => {
    const trimmed = rule.trim();
    if (!trimmed || policy.deny.includes(trimmed)) return;
    void save({ ...policy, deny: [...policy.deny, trimmed] });
    setDraft('');
  };

  return (
    <PageShell
      description="What every bot may and may not do with its computer. Rules are checked on every action before it happens, and a refusal is recorded in Activity with the rule that refused it."
      title="Boundaries"
    >
      <PageSection
        description="Stop the action, or record it and allow it. The second writes the same row and lets the action through, which is how a rule is tried on real traffic before it starts refusing anybody."
        title="When a rule matches"
      >
        <div className="mt-2 flex gap-2">
          {(['enforce', 'dry-run'] as const).map((mode) => (
            <Button
              key={mode}
              aria-pressed={policy.mode === mode}
              className={policy.mode === mode ? 'bg-foreground/5' : undefined}
              disabled={saving}
              onClick={() => void save({ ...policy, mode })}
              size="sm"
              variant="outline"
            >
              {mode === 'enforce' ? 'Stop the action' : 'Record it and allow it'}
            </Button>
          ))}
        </div>
        <p className="mt-2 text-muted-foreground text-xs">
          {policy.mode === 'enforce'
            ? 'The bot is stopped and told which rule refused it.'
            : 'Nothing is stopped. Every action a rule matches is recorded as it would have been refused.'}
        </p>
      </PageSection>

      <PageSection
        description={
          <>
            Checked first, and a match ends it: nothing below is consulted and the bot is told which
            rule refused it. Rules are CEL, and can ask about <code>tool.name</code>,{' '}
            <code>intent</code>, <code>bot.id</code>, <code>page.url</code>, <code>page.host</code>,
            the element being acted on, the <code>key</code> being pressed, the file being touched,
            and the <code>command</code> being run. A rule that cannot be evaluated counts as a
            match, so a mistyped deny refuses rather than quietly permitting what it was meant to
            forbid.
          </>
        }
        title="It may never"
      >
        {policy.deny.length === 0 ? (
          <p className="mt-2 text-muted-foreground text-sm">No rules. Every action is allowed and recorded.</p>
        ) : (
          <ul className="mt-2 divide-y divide-border rounded-md border border-border">
            {policy.deny.map((rule) => (
              <li className="flex items-center justify-between gap-4 px-3 py-2" key={rule}>
                <code className="min-w-0 break-all font-mono text-xs">{rule}</code>
                <Button
                  disabled={saving}
                  onClick={() => void save({ ...policy, deny: policy.deny.filter((one) => one !== rule) })}
                  size="sm"
                  variant="ghost"
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-3 flex gap-2">
          <Input
            aria-label="A rule, written in CEL"
            className="min-w-0 flex-1 font-mono text-xs"
            onChange={(event) => { setDraft(event.target.value); setSaved(false); }}
            onKeyDown={(event) => { if (event.key === 'Enter') addRule(draft); }}
            placeholder='tool.name == "computer_click" && contains(element.name, "submit")'
            value={draft}
          />
          <Button disabled={saving || draft.trim().length === 0} onClick={() => addRule(draft)} size="sm">
            Add rule
          </Button>
        </div>

        <ul className="mt-3 space-y-2">
          {PRESETS.map((preset) => (
            <li className="flex items-start gap-3" key={preset.rule}>
              <Button
                className="shrink-0"
                disabled={saving || policy.deny.includes(preset.rule)}
                onClick={() => addRule(preset.rule)}
                size="sm"
                variant="outline"
              >
                {preset.label}
              </Button>
              {preset.cost ? <span className="pt-1 text-muted-foreground text-xs">{preset.cost}</span> : null}
            </li>
          ))}
        </ul>
      </PageSection>

      <PageSection
        description="The floor, applied to anything the deny list did not catch. It is not a formality: an empty list here permits nothing, so clearing it refuses every action rather than allowing every action."
        title="Otherwise it may"
      >
        <ul className="mt-2 space-y-1">
          {policy.allow.map((rule) => (
            <li className="font-mono text-muted-foreground text-xs" key={rule}>
              {rule === 'true' ? 'true, anything not refused above' : rule}
            </li>
          ))}
        </ul>
      </PageSection>

      <p className="mt-8 text-muted-foreground text-xs">
        {problem ? (
          <span className="text-destructive" role="alert">{problem}</span>
        ) : saved ? (
          'Saved. It applies to the next action any bot takes.'
        ) : (
          'Changes apply to the next action any bot takes, and are kept: a restart comes back up enforcing what is here.'
        )}
      </p>
    </PageShell>
  );
}
