'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconRefresh } from '@tabler/icons-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Separator } from './ui/separator';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from './ui/item';
import { Collapsible } from './ui/collapsible';
import { PageRows, PageSection, PageShell } from './layout/page-shell';
import { cn } from './lib/cn';
import { api, type ConfigView, type ConnectStatus, type CopilotkitProject, type OpStatus } from './lib/openbot-api';

/**
 * Settings, as a page of its own rather than a tab.
 *
 * It was a tab on the Cortex dashboard, which worked until the full OpenBot
 * app was switched on: the window then prefers that app, and the tab — with
 * the ports, the bot ceiling, the keys and the CLI-coworker endpoint on it —
 * went with it. These settings belong to the deployment rather than to either
 * surface, so they answer at their own route and both can point at them.
 */
export default function OpenbotSettingsApp() {
  const [config, setConfig] = useState<ConfigView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const body = await api<{ config: ConfigView }>('/api/appstore/openbot-config');
      setConfig(body.config);
      setProblem(null);
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : 'Could not read the OpenBot configuration');
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  return (
    /*
      `w-full` is load-bearing: Cortex's own body is `display: flex`, so this
      is a flex item and would otherwise shrink to its content — leaving the
      page pinned to the left of an empty window. The dashboard never showed
      it because it carries its own full-height flex layout.
    */
    <div className="openbot-root min-h-screen w-full overflow-y-auto">
      {problem ? (
        <div className="mx-auto w-full max-w-5xl px-4 pt-4">
          <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm" role="alert">{problem}</p>
        </div>
      ) : null}
      {config ? <SettingsPage config={config} onSaved={refresh} /> : null}
    </div>
  );
}

function SettingsPage({ config, onSaved }: { config: ConfigView; onSaved: () => Promise<void> }) {
  const ui = useTranslations('interfaceLabels');
  const [cap, setCap] = useState(config.containerCap);
  const [memoryGb, setMemoryGb] = useState(Math.round((config.memoryBytes / 1024 ** 3) * 10) / 10);
  const [port, setPort] = useState(config.supervisorPort);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = useCallback(async (restart: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      await api('/api/appstore/openbot-config', {
        method: 'PUT',
        body: JSON.stringify({ containerCap: cap, memoryBytes: Math.round(memoryGb * 1024 ** 3), supervisorPort: port }),
      });
      if (restart) {
        await api('/api/appstore/openbot-config', { method: 'POST', body: JSON.stringify({ action: 'restart' }) });
      }
      setMessage(restart ? 'Saved and restarted.' : 'Saved. Restart to apply.');
      await onSaved();
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }, [cap, memoryGb, port, onSaved]);

  return (
    <PageShell description={ui('howOpenBotRunsOnThisMachine')} title={ui('settings')}>
      <SurfaceSection config={config} onChanged={onSaved} />

      <PageSection description={ui('eachOneIsAContainerWithItsOwnBrowser')} title={ui('botsAtOnce')}>
        <Input className="mt-2" max={8} min={1} onChange={(event) => setCap(Number(event.target.value))} type="number" value={cap} />
        <div className="mt-3 flex gap-2">
          <Button disabled={busy} onClick={() => void save(false)} size="sm" variant="outline">{ui('save')}</Button>
          <Button disabled={busy} onClick={() => void save(true)} size="sm">
            {busy ? ui('working') : ui('saveAndRestart')}
          </Button>
        </div>
        {message ? <p className="mt-2 text-muted-foreground text-sm">{message}</p> : null}
      </PageSection>

      <IntelligenceSection config={config} onChanged={onSaved} />

      {/*
        Everything a deployment needs and a person does not.
        Closed by default: these are ports, ceilings and secrets that already
        have working values, and a page that shows them all at once reads as a
        form with fourteen required fields.
      */}
      <Collapsible summary="Ports, memory, keys" title={ui('advanced')}>
        <PageSection description={ui('supervisorPortHint')} title={ui('supervisorPort')}>
          <Input className="mt-2" max={65535} min={1} onChange={(event) => setPort(Number(event.target.value))} type="number" value={port} />
        </PageSection>

        <PageSection description={ui('aCeilingNotAReservation')} title={ui('memoryPerBotGB')}>
          <Input className="mt-2" max={16} min={0.5} onChange={(event) => setMemoryGb(Number(event.target.value))} step={0.5} type="number" value={memoryGb} />
        </PageSection>

        <div className="mt-4 flex gap-2">
          <Button disabled={busy} onClick={() => void save(false)} size="sm" variant="outline">{ui('save')}</Button>
          <Button disabled={busy} onClick={() => void save(true)} size="sm">
            {busy ? ui('working') : ui('saveAndRestart')}
          </Button>
        </div>

        <RawKeys config={config} onChanged={onSaved} />
        <AgUiReference config={config} />
      </Collapsible>
    </PageShell>
  );
}

/**
 * Which of the two products this deployment is.
 *
 * First on the page because it decides what the other settings are even for,
 * and because this is the one thing that used to be un-sayable: the window
 * inferred it from whether a key was set, so saving a key silently replaced
 * the whole surface. components/openbot/FirstRun.tsx asks it once; this is
 * where the answer is changed.
 */
function SurfaceSection({ config, onChanged }: { config: ConfigView; onChanged: () => Promise<void> }) {
  const ui = useTranslations('interfaceLabels');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const choose = async (surface: 'cortex' | 'copilot') => {
    if (surface === config.surface) return;
    setBusy(true);
    setProblem(null);
    try {
      await api('/api/appstore/openbot-config', { method: 'PUT', body: JSON.stringify({ surface }) });
      await onChanged();
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : 'Could not save that choice');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageSection description={ui('takesEffectTheNextTimeThisWindowOpens')} title={ui('whichOpenBot')}>
      <div className="mt-2 flex flex-wrap gap-2">
        {([
          { id: 'cortex' as const, label: 'Cortex OpenBot', note: 'Chat in Cortex, kept on this machine' },
          { id: 'copilot' as const, label: 'Copilot OpenBot', note: 'Chat in OpenBot, kept on CopilotKit’s servers' },
        ]).map(({ id, label, note }) => (
          <Button
            key={id}
            aria-pressed={config.surface === id}
            className={cn(
              'h-auto flex-1 flex-col items-start gap-0.5 px-3 py-2 text-left',
              config.surface === id ? 'bg-foreground/10' : 'hover:bg-foreground/5',
            )}
            disabled={busy}
            onClick={() => void choose(id)}
            variant="ghost"
          >
            <span className="font-medium text-sm">{label}</span>
            <span className="text-muted-foreground text-xs">{note}</span>
          </Button>
        ))}
      </div>
      {problem ? <p className="mt-2 text-destructive text-sm" role="alert">{problem}</p> : null}
    </PageSection>
  );
}

// ── CopilotKit Intelligence ───────────────────────────────────────────────

/**
 * The optional half of OpenBot.
 *
 * Everything above this line runs entirely on this machine. What a key buys is
 * the rest of upstream's product — channels, an agent roster, its chat — and
 * the honest thing to say is what it costs, which is that conversations then
 * live on somebody else's servers under a free tier that keeps them for three
 * days. That sentence is on the page rather than in a doc nobody opens.
 */
function IntelligenceSection({ config, onChanged }: { config: ConfigView; onChanged: () => Promise<void> }) {
  const ui = useTranslations('interfaceLabels');
  const [apiKey, setApiKey] = useState('');
  const [licenseToken, setLicenseToken] = useState('');
  const [modelApiKey, setModelApiKey] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [op, setOp] = useState<OpStatus | null>(null);

  const intelligence = config.intelligence;

  // Driving the CopilotKit CLI from here instead of asking for a terminal.
  // The keys never come back to this page — the server saves them and reports
  // only whether each one arrived.
  const [connect, setConnect] = useState<ConnectStatus | null>(null);
  const connecting = connect?.state === 'signing-in' || connect?.state === 'fetching';

  const connectApi = useCallback(async (action: 'connect' | 'cancel' | 'status', force = false) => {
    const body = await api<{ status: ConnectStatus }>('/api/openbot/copilotkit', {
      method: 'POST',
      body: JSON.stringify({ action, ...(force ? { force: true } : {}) }),
    });
    setConnect(body.status);
    return body.status;
  }, []);

  useEffect(() => {
    if (!connecting) return;
    const timer = setInterval(async () => {
      try {
        const status = await connectApi('status');
        if (status.state === 'success') await onChanged();
      } catch {
        // The next tick is a second away.
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [connecting, connectApi, onChanged]);

  // Opening it for them is the point: `login --json` deliberately does NOT
  // open a browser, so that a window like this one can.
  // The picker `copilotkit project select` would have shown in a terminal.
  const [projects, setProjects] = useState<CopilotkitProject[] | null>(null);
  const [newProject, setNewProject] = useState('');
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    if (!connect?.needsProject) return;
    void api<{ projects: CopilotkitProject[] }>('/api/openbot/copilotkit', {
      method: 'POST',
      body: JSON.stringify({ action: 'projects' }),
    })
      .then((body) => setProjects(body.projects))
      .catch(() => setProjects([]));
  }, [connect?.needsProject]);

  const chooseProject = useCallback(async (action: 'use-project' | 'create-project', payload: Record<string, string>) => {
    setPicking(true);
    setMessage(null);
    try {
      const body = await api<{ status: ConnectStatus }>('/api/openbot/copilotkit', {
        method: 'POST',
        body: JSON.stringify({ action, ...payload }),
      });
      setConnect(body.status);
      setNewProject('');
      await onChanged();
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'Could not set that project up');
    } finally {
      setPicking(false);
    }
  }, [onChanged]);

  // Pasting the key they already hold, rather than minting a second one.
  const [existingKey, setExistingKey] = useState('');
  const saveExistingKey = useCallback(async () => {
    setPicking(true);
    setMessage(null);
    try {
      await api('/api/appstore/openbot-config', {
        method: 'PUT',
        body: JSON.stringify({ intelligence: { apiKey: existingKey.trim() } }),
      });
      setExistingKey('');
      setConnect(null);
      setMessage('Saved.');
      await onChanged();
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'Could not save that key');
    } finally {
      setPicking(false);
    }
  }, [existingKey, onChanged]);

  const openedAuthUrl = useRef<string | null>(null);
  useEffect(() => {
    const url = connect?.authUrl;
    if (!url || openedAuthUrl.current === url) return;
    openedAuthUrl.current = url;
    window.open(url, '_blank', 'noopener');
  }, [connect?.authUrl]);

  // While a build runs, poll the same op status the Store card reads. The image
  // is around five gigabytes, so this is minutes, not seconds, and a button
  // that just says "Working…" for that long reads as a hang.
  useEffect(() => {
    if (!op || op.state !== 'running') return;
    const timer = setInterval(async () => {
      try {
        const body = await api<{ status: OpStatus }>('/api/appstore/openbot-config', {
          method: 'POST',
          body: JSON.stringify({ action: 'op-status' }),
        });
        setOp(body.status);
        if (body.status.state !== 'running') await onChanged();
      } catch {
        // The next tick is seconds away.
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [op, onChanged]);

  const saveKeys = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    try {
      await api('/api/appstore/openbot-config', {
        method: 'PUT',
        body: JSON.stringify({
          intelligence: {
            ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
            ...(licenseToken.trim() ? { licenseToken: licenseToken.trim() } : {}),
            ...(modelApiKey.trim() ? { modelApiKey: modelApiKey.trim() } : {}),
          },
        }),
      });
      setApiKey('');
      setLicenseToken('');
      setModelApiKey('');
      setMessage('Saved.');
      await onChanged();
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }, [apiKey, licenseToken, modelApiKey, onChanged]);

  const runOp = useCallback(async (action: 'intelligence-up' | 'intelligence-down') => {
    setBusy(true);
    setMessage(null);
    try {
      const body = await api<{ status: OpStatus }>('/api/appstore/openbot-config', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setOp(body.status);
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'That did not start');
    } finally {
      setBusy(false);
    }
  }, []);

  const running = op?.state === 'running';

  return (
    <PageSection
      description={ui('copilotStorageHint')}
      title={ui('copilotKitAccount')}
    >
      {/*
        Upstream's instructions here are three CLI commands and two secrets to
        copy back by hand. That is a developer's errand, so the app runs them:
        the only thing left for a person is signing in on CopilotKit's own site,
        which nothing else can do for them.
      */}
      <div className="mt-3 rounded-lg border border-border bg-card p-4">
        <p className="font-medium text-sm">
          {intelligence.available ? 'Connected.' : 'Not connected yet.'}
        </p>
        <p className="mt-1 text-muted-foreground text-xs">
          Signs you in through your browser. Nothing to copy.
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button disabled={connecting || busy} onClick={() => void connectApi('connect')} size="sm">
            {connecting ? ui('connecting') : intelligence.available ? ui('connectAgain') : ui('connectCopilotKit')}
          </Button>
          {connecting ? (
            <Button onClick={() => void connectApi('cancel')} size="sm" variant="ghost">{ui('cancel')}</Button>
          ) : null}
          {/* The popup is opened automatically; this is here for when a
              browser refuses it, which is silent when it happens. */}
          {connect?.authUrl ? (
            <a
              className="text-primary text-xs underline underline-offset-4"
              href={connect.authUrl}
              rel="noreferrer"
              target="_blank"
            >
              {ui('openTheSignInPage')}
            </a>
          ) : null}
        </div>

        {connect && connect.state !== 'idle' && connect.state !== 'warning' ? (
          <p className="mt-3 flex items-center gap-2 text-xs">
            {connecting ? <IconRefresh className="animate-spin text-muted-foreground" /> : null}
            <span className={connect.state === 'error' ? 'text-destructive' : 'text-muted-foreground'}>
              {connect.state === 'error' ? connect.error : connect.phase}
            </span>
          </p>
        ) : null}

        {connect?.state === 'success' ? (
          <p className="mt-1 text-success text-xs">
            Runtime key and licence saved. Turn the full OpenBot on below.
          </p>
        ) : null}

        {connect?.state === 'warning' && connect.keyAlreadySet ? (
          <div className="mt-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
            <p className="font-medium text-sm">You already have a key here.</p>
            <p className="mt-1 text-muted-foreground text-xs">
              CopilotKit can only issue new keys, never show you an existing one again — so
              connecting again would leave a second key in your dashboard. If you meant to use a key
              you already have, copy it from your project&rsquo;s{' '}
              <a
                className="text-primary underline underline-offset-4"
                href="https://intelligence.copilotkit.ai"
                rel="noreferrer"
                target="_blank"
              >
                {ui('apiKeysPage')}
              </a>{' '}
              and paste it here.
            </p>

            <div className="mt-3 flex gap-2">
              <Input
                aria-label={ui('anExistingCopilotKitRuntimeKey')}
                autoComplete="off"
                className="min-w-0 flex-1"
                onChange={(event) => setExistingKey(event.target.value)}
                placeholder="cpk-…"
                type="password"
                value={existingKey}
              />
              <Button disabled={picking || !existingKey.trim()} onClick={() => void saveExistingKey()} size="sm">
                {picking ? ui('saving') : ui('useThisKey')}
              </Button>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button disabled={picking} onClick={() => void connectApi('connect', true)} size="sm" variant="outline">
                {ui('issueANewKeyAnyway')}
              </Button>
              <Button onClick={() => setConnect(null)} size="sm" variant="ghost">{ui('keepWhatIHave')}</Button>
            </div>
          </div>
        ) : null}

        {connect?.needsProject ? (
          <div className="mt-4 border-border border-t pt-4">
            {projects === null ? (
              <p className="text-muted-foreground text-xs">Loading your projects…</p>
            ) : projects.length > 0 ? (
              <>
                <p className="font-medium text-xs">Which project should this use?</p>
                <PageRows>
                  {projects.map((project, index) => (
                    <div key={project.id}>
                      <Item size="sm">
                        <ItemContent>
                          <ItemTitle>{project.name}</ItemTitle>
                          <ItemDescription>{project.slug}</ItemDescription>
                        </ItemContent>
                        <ItemActions>
                          <Button
                            disabled={picking}
                            onClick={() => void chooseProject('use-project', { projectId: project.id })}
                            size="sm"
                            variant="outline"
                          >
                            {ui('useThis')}
                          </Button>
                        </ItemActions>
                      </Item>
                      {index !== projects.length - 1 && <Separator />}
                    </div>
                  ))}
                </PageRows>
              </>
            ) : (
              <p className="font-medium text-xs">You have no project yet. Name one and this finishes the rest.</p>
            )}

            <form
              className="mt-3 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!newProject.trim()) return;
                void chooseProject('create-project', { name: newProject.trim() });
              }}
            >
              <Input
                aria-label={ui('newCopilotKitProjectName')}
                className="min-w-0 flex-1"
                onChange={(event) => setNewProject(event.target.value)}
                placeholder={projects && projects.length > 0 ? ui('orCreateANewOneNameIt') : ui('nameItMyBotsWorkAnything')}
                value={newProject}
              />
              <Button disabled={picking || !newProject.trim()} size="sm" type="submit">
                {picking ? ui('working') : ui('create')}
              </Button>
            </form>
          </div>
        ) : null}
      </div>

      {op && op.state !== 'idle' ? (
        <p className="mt-3 text-muted-foreground text-sm">
          {op.state === 'error' ? op.error : `${op.phase} · ${op.progress}%`}
        </p>
      ) : null}
      {message ? <p className="mt-3 text-muted-foreground text-sm">{message}</p> : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          disabled={busy || running || !intelligence.available}
          onClick={() => void runOp('intelligence-up')}
          size="sm"
        >
          {/*
            The first build is around five gigabytes and takes minutes. A
            button reading "Building…" for that long is indistinguishable from
            a hang — which is exactly what it was reported as — so it carries
            the phase and the percentage the installer already tracks.
          */}
          {running ? `${op?.phase ?? 'Building'} · ${op?.progress ?? 0}%` : ui('turnCopilotOpenBotOn')}
        </Button>
        <Button disabled={busy || running} onClick={() => void runOp('intelligence-down')} size="sm" variant="ghost">
          {ui('turnItOff')}
        </Button>
      </div>

      <p className="mt-3 text-muted-foreground text-xs">
        {intelligence.available
          ? 'A coworker is already set up and needs no model key. Turning it off keeps its data.'
          : 'Connect above first.'}
      </p>
    </PageSection>
  );
}

// ── Advanced ──────────────────────────────────────────────────────────────

/**
 * The three keys, pasted by hand.
 *
 * A second way in, not the way in. `IntelligenceSection` above signs somebody
 * in and saves the first two for them; this is for a key you already hold and
 * for the model key, which nothing can fetch on your behalf. Its own state and
 * its own save, so nothing here is entangled with the guided flow.
 *
 * None of the three is ever read back. The config view reports each as
 * `configured` and never its value, which is why the fields start empty and a
 * blank one means "leave it alone" rather than "clear it".
 */
function RawKeys({ config, onChanged }: { config: ConfigView; onChanged: () => Promise<void> }) {
  const ui = useTranslations('interfaceLabels');
  const [apiKey, setApiKey] = useState('');
  const [licenseToken, setLicenseToken] = useState('');
  const [modelApiKey, setModelApiKey] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const intelligence = config.intelligence;

  const save = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    try {
      await api('/api/appstore/openbot-config', {
        method: 'PUT',
        body: JSON.stringify({
          intelligence: {
            ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
            ...(licenseToken.trim() ? { licenseToken: licenseToken.trim() } : {}),
            ...(modelApiKey.trim() ? { modelApiKey: modelApiKey.trim() } : {}),
          },
        }),
      });
      setApiKey('');
      setLicenseToken('');
      setModelApiKey('');
      setMessage('Saved.');
      await onChanged();
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }, [apiKey, licenseToken, modelApiKey, onChanged]);

  const field = (
    id: string,
    label: string,
    saved: boolean,
    value: string,
    set: (next: string) => void,
    placeholder: string,
  ) => (
    <>
      <label className="mt-3 block text-sm" htmlFor={id}>
        {label} {saved ? <span className="text-muted-foreground">{ui('savedStatus')}</span> : null}
      </label>
      <Input
        autoComplete="off"
        className="mt-1"
        id={id}
        onChange={(event) => set(event.target.value)}
        placeholder={saved ? ui('savedTypeToReplace') : placeholder}
        type="password"
        value={value}
      />
    </>
  );

  return (
    <PageSection
      description={ui('copilotKeyHint')}
      title={ui('keys')}
    >
      {field('openbot-cpk-key', 'Runtime key', intelligence.apiKeyConfigured, apiKey, setApiKey, 'cpk-…')}
      {field('openbot-cpk-licence', 'Licence token', intelligence.licenseTokenConfigured, licenseToken, setLicenseToken, 'Licence token')}
      {field('openbot-model-key', 'Model key', intelligence.modelApiKeyConfigured, modelApiKey, setModelApiKey, 'sk-…')}
      {/*
        Not a warning any more, and that is the point of the tenant package.
        The coworker Cortex ships is `remote-ag-ui`, which upstream's registry
        gates on a valid URL rather than a model credential — so a deployment
        with no model key answers perfectly well. This key only matters if you
        add a coworker of your own that carries no model.
      */}
      <p className="mt-2 text-muted-foreground text-xs">
        The model key is optional: the coworker Cortex sets up thinks with your CLI. It is only
        needed for a coworker you add yourself that has no model of its own.
      </p>
      {message ? <p className="mt-2 text-muted-foreground text-sm">{message}</p> : null}
      <Button
        className="mt-3"
        disabled={busy || (!apiKey.trim() && !licenseToken.trim() && !modelApiKey.trim())}
        onClick={() => void save()}
        size="sm"
        variant="outline"
      >
        {ui('saveKeys')}
      </Button>
    </PageSection>
  );
}

/**
 * Where the CLI coworker answers.
 *
 * Reference, not an instruction. It used to be a step: copy this URL into
 * OpenBot's "Agent endpoint" field, then go and find MANAGED_AGENT_TOKEN in
 * openbot.env. Cortex holds both values, so the tenant package it installs now
 * declares the coworker with them already filled in
 * (scripts/openbot/tenant/agents.yaml) and nobody copies anything.
 *
 * It stays visible because somebody adding a second coworker by hand, or
 * debugging why one cannot be reached, needs to see the address.
 */
function AgUiReference({ config }: { config: ConfigView }) {
  const ui = useTranslations('interfaceLabels');
  return (
    <PageSection description={ui('alreadyWiredIntoTheCoworkerCortexInstalls')} title={ui('coworkerEndpoint')}>
      <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-background p-2 font-mono text-xs">{config.agUi.url}</pre>
      <p className="mt-2 text-muted-foreground text-xs">
        {config.agUi.tokenConfigured
          ? 'Its shared secret is sent automatically as x-openbot-agent-token.'
          : 'No shared secret yet — install or repair OpenBot first.'}
      </p>
    </PageSection>
  );
}
