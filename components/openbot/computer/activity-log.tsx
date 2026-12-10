/*
 * Ported from CopilotKit/openbot, commit 6826e11afd52f03c30af2d873203792acad95f63 (MIT).
 * Upstream path: app/src/components/computer/activity-log.tsx
 *
 * The look is theirs, line for line. The SOURCE is not, and the difference is
 * worth stating: upstream reads an in-memory per-session store, so its pane is
 * empty on a tab opened after the work happened, and it says so ("this is a
 * window, and it is allowed to be empty"). Cortex writes an audit row for every
 * decision before the action runs, so this reads that instead — the same rows
 * the Activity tab and `tail -f` see, and they survive a reload.
 *
 * That also means one entry kind upstream does not have: a refusal here is a
 * real recorded decision with the rule that made it, not a transcript note.
 */
'use client';

import { IconFile, IconFolder, IconTerminal2, IconWorld } from '@tabler/icons-react';
import { CommandOutput } from './command-output';

export type ActivityKind = 'command' | 'read_file' | 'write_file' | 'list_files' | 'browser';

export interface ActivityEntry {
  id: string;
  at: number;
  kind: ActivityKind;
  /** What it was done to: the command, the path, the host. */
  subject: string;
  output: string;
  refused?: boolean;
  /** The rule that refused it, when one did. */
  rule?: string | null;
  exitCode?: number;
}

const ICONS = {
  command: IconTerminal2,
  read_file: IconFile,
  write_file: IconFile,
  list_files: IconFolder,
  browser: IconWorld,
} as const;

/** What the line says was done. The subject beside it says what it was done to. */
const LABELS = {
  command: 'Ran',
  read_file: 'Read',
  write_file: 'Saved',
  list_files: 'Listed',
  browser: 'Browsed',
} as const;

function timeOf(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function Entry({ entry }: { entry: ActivityEntry }) {
  const Icon = ICONS[entry.kind];
  const failed = entry.refused === true || (typeof entry.exitCode === 'number' && entry.exitCode !== 0);

  return (
    <li className="border-border/60 border-b py-2 last:border-b-0">
      <div className="flex items-baseline gap-2">
        <Icon
          aria-hidden
          className={`size-3.5 shrink-0 translate-y-0.5 ${failed ? 'text-destructive' : 'text-muted-foreground'}`}
        />
        <span className="shrink-0 text-muted-foreground text-xs">{LABELS[entry.kind]}</span>
        {/*
          The subject wraps rather than truncating. In a transcript one line per
          call is what keeps it readable; here the whole point is to see exactly
          what ran, and a long command with its middle cut out is the one thing
          this pane must not do.
        */}
        <code className="min-w-0 break-all font-mono text-xs">{entry.subject}</code>
        <span className="ml-auto shrink-0 text-[10px] text-muted-foreground tabular-nums">
          {timeOf(entry.at)}
        </span>
      </div>

      {entry.refused === true ? (
        <div className="mt-1 pl-5">
          <p className="text-destructive text-xs">{entry.output || 'A boundary refused it.'}</p>
          {entry.rule ? (
            // Naming the rule is what makes a refusal actionable rather than
            // mysterious: it is the string to go and edit in Boundaries.
            <code className="mt-1 block break-all font-mono text-[10px] text-muted-foreground">
              {entry.rule}
            </code>
          ) : null}
        </div>
      ) : entry.output ? (
        <div className="mt-1 max-h-64 overflow-auto pl-5">
          <CommandOutput
            {...(entry.exitCode !== undefined ? { exitCode: entry.exitCode } : {})}
            output={entry.output}
          />
        </div>
      ) : null}
    </li>
  );
}

export function ActivityLog({ entries }: { entries: ActivityEntry[] }) {
  if (entries.length === 0) {
    return (
      <p className="py-6 text-center text-muted-foreground text-sm">
        Nothing yet. What a bot does on its computer — pages it opens, commands it runs, files it
        touches — appears here as it happens.
      </p>
    );
  }

  return (
    <ul className="min-w-0">
      {entries.map((entry) => (
        <Entry entry={entry} key={entry.id} />
      ))}
    </ul>
  );
}
