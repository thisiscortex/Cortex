'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { IconCheck, IconRefresh } from '@tabler/icons-react';

import { api, type ConfigView } from './lib/openbot-api';
import { useCopilotkit } from './lib/use-copilotkit';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from './ui/item';
import { PageRows } from './layout/page-shell';
import { Separator } from './ui/separator';
import { cn } from './lib/cn';

/**
 * Everything between choosing Copilot OpenBot and being inside it.
 *
 * This screen exists because the first attempt did not have one. Choosing
 * Copilot saved the choice and then showed Cortex's own dashboard — correct in
 * the sense that the window will not open a container that is not running, and
 * wrong in every sense that matters: the person had just chosen a product and
 * was looking at the other one. Sending them to the settings page instead was
 * no better; settings is where you go to change a decision, not to finish one.
 *
 * So the choice leads here, and this leads into the app. Three steps, in the
 * order they must happen, each one showing whether it is done — because two of
 * them (a browser sign-in, a five-gigabyte build) take long enough that a
 * screen with no progress on it reads as a screen that is stuck.
 */
export function CopilotSetup({ config, onChanged }: { config: ConfigView; onChanged: () => Promise<void> }) {
  const ui = useTranslations('interfaceLabels');
  const {
    busy, chooseProject, connect, connectApi, connecting, message,
    op, projects, running, runOp, saveExistingKey, setConnect,
  } = useCopilotkit(onChanged);

  const [existingKey, setExistingKey] = useState('');
  const [newProject, setNewProject] = useState('');
  const [entering, setEntering] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const signedIn = config.intelligence.available;
  // Running is not something this page can see directly: the app answers on a
  // different origin. What it can see is the op it started.
  const turnedOn = op?.state === 'success' && op.op === 'intelligence-up';

  /*
   * Into the app, in this same window.
   *
   * Not `window.location`: the OpenBot window confines navigation to Cortex's
   * origin, so pointing it at the app's port from here would be treated as a
   * link out and handed to the system browser. The main process owns this move
   * and re-checks the config before making it.
   */
  const enterApp = async () => {
    setEntering(true);
    setProblem(null);
    try {
      const opened = await window.cortexOpenbot?.enterApp?.();
      if (opened?.ok) return;
      setProblem(opened?.error || 'OpenBot is not answering yet. Give it a moment and try again.');
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : 'Could not open OpenBot');
    } finally {
      setEntering(false);
    }
  };

  const switchToCortex = async () => {
    await api('/api/appstore/openbot-config', { method: 'PUT', body: JSON.stringify({ surface: 'cortex' }) });
    await onChanged();
  };

  return (
    /*
      Centred rather than pinned to the top. This is a two-item checklist in a
      window sized for a live browser view, and hung from the top it left most
      of the screen empty below it — which reads as a page that failed to
      finish loading rather than one with little to say.
    */
    <div className="mx-auto flex min-h-full w-full max-w-xl flex-col justify-center p-6">
      <div className="flex flex-col items-center text-center">
        <h2 className="font-medium text-muted-foreground text-sm uppercase tracking-tight">Copilot OpenBot</h2>
        <h1 className="mt-1.5 font-bold text-2xl tracking-tight">Two steps and it&rsquo;s yours</h1>
        <p className="mt-2 max-w-prose text-muted-foreground text-sm">
          Your bots are already installed. This connects the part that runs OpenBot&rsquo;s own
          channels and chat.
        </p>
      </div>

      {/*
        ONE CARD, TWO ROWS, NOT TWO CARDS.
        Two separate boxes read as two unrelated things you could do in either
        order. These have an order — the second cannot start until the first
        finishes — and a single list with a rule between rows is the shape that
        says so. Same idiom as PageRows elsewhere in this dashboard.
      */}
      <div className="mt-8 overflow-hidden rounded-xl border border-border bg-card">
      <Step done={signedIn} index={1} title={ui('signInToCopilotKit')}>
        {signedIn ? (
          <p className="text-muted-foreground text-sm">Connected. Nothing to copy — the keys were saved for you.</p>
        ) : (
          <>
            <p className="text-muted-foreground text-sm">
              Opens CopilotKit in your browser. It comes back with both keys on its own.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button disabled={connecting || busy} onClick={() => void connectApi('connect')} size="sm">
                {connecting ? <IconRefresh className="animate-spin" /> : null}
                {connecting ? ui('waitingForTheBrowser') : ui('connectCopilotKit')}
              </Button>
              {connecting ? (
                <Button className="text-muted-foreground" onClick={() => void connectApi('cancel')} size="sm" variant="ghost">
                  {ui('cancel')}
                </Button>
              ) : null}
              {/* The popup is opened automatically; this is for a browser that
                  refuses it, which happens silently. */}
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
              <p
                className={cn(
                  'mt-2 text-xs',
                  connect.state === 'error' ? 'text-destructive' : 'text-muted-foreground',
                )}
                role={connect.state === 'error' ? 'alert' : undefined}
              >
                {connect.state === 'error' ? connect.error : connect.phase}
              </p>
            ) : null}
          </>
        )}

        {/*
          A key already exists, and CopilotKit will never show it again.
          Connecting a second time mints a second key and leaves the first one
          dead in their dashboard, so the choice is put in front of them.
        */}
        {connect?.state === 'warning' && connect.keyAlreadySet ? (
          <div className="mt-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
            <p className="font-medium text-sm">You already have a key here.</p>
            <p className="mt-1 text-muted-foreground text-xs">
              CopilotKit can only issue new keys, never show an existing one again. Paste the one you
              have, from your project&rsquo;s{' '}
              <a
                className="text-primary underline underline-offset-4"
                href="https://intelligence.copilotkit.ai"
                rel="noreferrer"
                target="_blank"
              >
                {ui('apiKeysPage')}
              </a>.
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
              <Button
                disabled={busy || !existingKey.trim()}
                onClick={() => { void saveExistingKey(existingKey); setExistingKey(''); }}
                size="sm"
              >
                {ui('useThisKey')}
              </Button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button disabled={busy} onClick={() => void connectApi('connect', true)} size="sm" variant="outline">
                {ui('issueANewKeyAnyway')}
              </Button>
              <Button onClick={() => setConnect(null)} size="sm" variant="ghost">{ui('keepWhatIHave')}</Button>
            </div>
          </div>
        ) : null}

        {/* `copilotkit project select` refuses to run without a terminal, so
            the picker it would have shown is drawn here instead. */}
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
                            disabled={busy}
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
                setNewProject('');
              }}
            >
              <Input
                aria-label={ui('newCopilotKitProjectName')}
                className="min-w-0 flex-1"
                onChange={(event) => setNewProject(event.target.value)}
                placeholder={projects && projects.length > 0 ? ui('orCreateANewOneNameIt') : ui('nameItMyBotsWorkAnything')}
                value={newProject}
              />
              <Button disabled={busy || !newProject.trim()} size="sm" type="submit">{ui('create')}</Button>
            </form>
          </div>
        ) : null}
      </Step>

      <Separator />

      <Step done={turnedOn} index={2} pending={!signedIn} title={ui('turnItOn')}>
        <p className="text-muted-foreground text-sm">
          {signedIn
            ? 'Builds OpenBot the first time, which takes a few minutes. After that it starts in seconds.'
            : 'Available once you are signed in.'}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button disabled={!signedIn || busy || running} onClick={() => void runOp('intelligence-up')} size="sm">
            {running ? `${op?.phase ?? 'Building'} · ${op?.progress ?? 0}%` : turnedOn ? ui('startAgain') : ui('turnItOn')}
          </Button>
          {running ? <IconRefresh className="size-4 animate-spin text-muted-foreground" /> : null}
        </div>
        {op?.state === 'error' ? (
          <p className="mt-2 text-destructive text-sm" role="alert">{op.error}</p>
        ) : null}
      </Step>
      </div>

      {turnedOn ? (
        <div className="mt-8 rounded-lg border border-success/40 bg-success/10 p-4">
          <p className="font-medium text-sm">Ready.</p>
          <p className="mt-1 text-muted-foreground text-xs">
            A coworker that thinks with your own CLI is already set up. No model key needed.
          </p>
          <Button className="mt-3" disabled={entering} onClick={() => void enterApp()} size="sm">
            {entering ? ui('opening') : ui('openOpenBot')}
          </Button>
        </div>
      ) : null}

      {problem ? (
        <p className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm" role="alert">
          {problem}
        </p>
      ) : null}
      {message ? <p className="mt-3 text-muted-foreground text-sm">{message}</p> : null}

      {/*
        A way out that is not a dead end. Somebody who came here and changed
        their mind — or who cannot sign in right now — should not have to hunt
        through settings to get a working product back.
      */}
      <p className="mt-8 text-center text-muted-foreground text-xs">
        Not now?{' '}
        <button className="text-primary underline underline-offset-4" onClick={() => void switchToCortex()} type="button">
          {ui('useCortexOpenBotInstead')}
        </button>{' '}
        — your bots are the same either way.
      </p>
    </div>
  );
}

/**
 * One numbered step.
 *
 * The tick is the whole point: two of these take minutes, and coming back to
 * this screen after a build has to answer "did that work?" before anything
 * else. `pending` greys a step that cannot be started yet rather than hiding
 * it, so the shape of what is left stays visible from the first screen.
 */
function Step({
  children,
  done,
  index,
  pending = false,
  title,
}: {
  children: React.ReactNode;
  done: boolean;
  index: number;
  pending?: boolean;
  title: string;
}) {
  const waiting = pending && !done;
  return (
    /*
      A pending step is MUTED, NOT FADED. `opacity` was the first attempt and
      it dims the border and the background along with the text, so the row
      stopped looking like part of the card and started looking like something
      that had failed to render. Only the words go quiet; the box stays solid.
    */
    <section className="flex gap-3 p-4">
      <span
        aria-hidden
        className={cn(
          'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs',
          done ? 'bg-success/20 text-success' : waiting ? 'bg-muted/50 text-muted-foreground/60' : 'bg-muted text-muted-foreground',
        )}
      >
        {done ? <IconCheck className="size-4" /> : index}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className={cn('font-bold text-base', waiting ? 'text-muted-foreground' : '')}>{title}</h2>
        <div className="mt-2">{children}</div>
      </div>
    </section>
  );
}
