'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api, type ConfigView } from './lib/openbot-api';
import { AbstractCardArt } from './agents/abstract-avatar';
import { Button } from './ui/button';

/**
 * The one question a new deployment has to answer.
 *
 * OpenBot is two products sharing a stack, and until now which one you got was
 * a side effect: a CopilotKit key made the window open into upstream's app, no
 * key left you here. Saving a key therefore replaced the whole window without
 * asking, and there was no way to say "a key AND this dashboard".
 *
 * So it is asked, once, out loud. The answer is stored (`surface` in
 * lib/openbot-config.ts) and changeable from Settings, which this screen says
 * on it — a first-run screen that reads as irreversible gets answered by
 * guessing, and a guess about where conversations are stored is the wrong
 * thing to guess about.
 *
 * WHAT IS DELIBERATELY NOT HERE: keys, endpoints, ports. Choosing Copilot does
 * not ask for anything yet; the sign-in is a step of its own, after the choice,
 * where the person can see what they are signing into.
 */
export function FirstRun({ config, onChosen }: { config: ConfigView; onChosen: () => Promise<void> }) {
  const [busy, setBusy] = useState<'cortex' | 'copilot' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  /*
   * Save the answer, and let this route become what was chosen.
   *
   * NO NAVIGATION. An earlier attempt sent a Copilot chooser to the settings
   * page, on the reasoning that the keys live there — but settings is where
   * you go to change a decision, not to finish making one, and it arrives with
   * ports and memory ceilings beside the one thing they came for. The
   * dashboard route renders Copilot's own setup when that is what this
   * deployment is; refreshing the config is all that is needed to get there.
   */
  const choose = async (surface: 'cortex' | 'copilot') => {
    setBusy(surface);
    setProblem(null);
    try {
      await api('/api/appstore/openbot-config', { method: 'PUT', body: JSON.stringify({ surface }) });
      await onChosen();
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : 'Could not save that choice');
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col p-4 pt-8">
      <div className="flex flex-col items-center text-center">
        <h2 className="font-medium text-muted-foreground text-sm uppercase tracking-tight">OpenBot</h2>
        <h1 className="mt-1.5 font-bold text-2xl tracking-tight">Which one do you want?</h1>
        <p className="mt-2 max-w-prose text-muted-foreground text-sm">
          Both run the same bots, each in its own container with its own browser and files. They
          differ in where you chat and where those conversations are kept.
        </p>
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <Choice
          busy={busy === 'cortex'}
          disabled={busy !== null}
          facts={['Chat inside Cortex', 'Everything stays on this machine', 'Nothing else to set up']}
          onChoose={() => void choose('cortex')}
          seed="cortex-openbot"
          title="Cortex OpenBot"
          verb="Use this"
        />
        <Choice
          busy={busy === 'copilot'}
          disabled={busy !== null}
          facts={[
            'Chat inside OpenBot, with channels',
            'Conversations live on CopilotKit’s servers',
            'Needs a CopilotKit sign-in — one click, no terminal',
          ]}
          onChoose={() => void choose('copilot')}
          seed="copilot-openbot"
          title="Copilot OpenBot"
          verb="Set this up"
        />
      </div>

      {problem ? (
        <p className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm" role="alert">
          {problem}
        </p>
      ) : null}

      <p className="mt-6 text-center text-muted-foreground text-xs">
        Changeable later in Settings. Your bots are the same either way.
        {config.installed ? '' : ' OpenBot is not installed yet — install it from the App Store first.'}
      </p>
    </div>
  );
}

/**
 * One of the two cards.
 *
 * Facts as a list rather than a paragraph, because this is a comparison: two
 * paragraphs make a person hold both in their head at once, three aligned
 * lines let them read across.
 */
function Choice({
  busy,
  disabled,
  facts,
  onChoose,
  seed,
  title,
  verb,
}: {
  busy: boolean;
  disabled: boolean;
  facts: string[];
  onChoose: () => void;
  seed: string;
  title: string;
  verb: string;
}) {
  const ui = useTranslations('interfaceLabels');
  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card">
      <div className="relative h-24 w-full overflow-hidden bg-foreground/10">
        <AbstractCardArt seed={seed} />
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <p className="font-medium text-sm">{title}</p>
        <ul className="flex flex-col gap-1.5">
          {facts.map((fact) => (
            <li className="text-muted-foreground text-xs leading-relaxed" key={fact}>
              {fact}
            </li>
          ))}
        </ul>
        <Button className="mt-auto w-full" disabled={disabled} onClick={onChoose} size="sm">
          {busy ? ui('saving') : verb}
        </Button>
      </div>
    </div>
  );
}
