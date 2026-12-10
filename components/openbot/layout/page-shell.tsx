/*
 * Ported from CopilotKit/openbot, commit 6826e11afd52f03c30af2d873203792acad95f63 (MIT).
 * Upstream path: app/src/components/layout/page-shell.tsx
 *
 * Two changes, both because this is a Next app rather than their Vite SPA:
 * the TanStack Router `backButton` is gone (the dashboard navigates by tabs, so
 * there is nothing to go back to), and the top padding is smaller because these
 * sections sit under a tab bar rather than at the top of a routed page.
 */
'use client';

import type * as React from 'react';
import { cn } from '../lib/cn';

/**
 * `prose` is the default because configuration is mostly reading. A measure of
 * around 65 characters is where prose stays comfortable, and a row of
 * label-and-control has no business being wider than the sentence explaining it.
 *
 * `wide` exists for the screens you scan rather than read — the activity trail,
 * and the live screen, which is a 1280-wide viewport and looks like nothing at
 * half that.
 */
type ShellWidth = 'prose' | 'wide';

const WIDTHS: Record<ShellWidth, string> = {
  prose: 'max-w-2xl',
  wide: 'max-w-5xl',
};

export function PageShell({
  action,
  children,
  className,
  description,
  title,
  width = 'prose',
}: {
  /** Sits on the title's baseline. For the page's one primary verb, if it has one. */
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  description?: React.ReactNode;
  title: string;
  width?: ShellWidth;
}) {
  return (
    <div className={cn('mx-auto flex w-full flex-col px-4 py-8', WIDTHS[width], className)}>
      <header className="flex flex-col gap-2">
        <div className="flex flex-row items-center justify-between gap-4">
          <h1 className="font-bold text-2xl">{title}</h1>
          {action}
        </div>
        {description ? (
          <p className="max-w-prose text-pretty text-muted-foreground text-sm leading-relaxed">
            {description}
          </p>
        ) : null}
      </header>
      {children}
    </div>
  );
}

/**
 * A titled group of rows.
 *
 * The gap above a section is deliberately large. These pages are lists of
 * unrelated decisions, and the space is what stops the eye running two of them
 * together — it is doing the work a divider would otherwise do, without drawing
 * a line.
 */
export function PageSection({
  action,
  children,
  className,
  description,
  title,
}: {
  action?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  description?: React.ReactNode;
  title?: string;
}) {
  return (
    <section className={cn('mt-10', className)}>
      {title ? (
        <div className="flex min-h-8 flex-row items-center justify-between gap-4">
          <h2 className="font-bold text-lg">{title}</h2>
          {action}
        </div>
      ) : null}
      {description ? (
        <p className="mt-1 max-w-prose text-pretty text-muted-foreground text-sm leading-relaxed">
          {description}
        </p>
      ) : null}
      {children}
    </section>
  );
}

/**
 * The card that rows live in.
 *
 * Rows are `<Item size="sm">` with a `<Separator />` between them; this is only
 * the border around them. Rendering nothing when there is nothing is deliberate
 * — an empty bordered box reads as a thing that failed to load, where absence
 * reads as nothing to see yet.
 */
export function PageRows({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'mt-4 overflow-hidden rounded-lg border border-border bg-card',
        '[&_[data-slot=item]]:rounded-none',
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * What a section says when it has nothing to list.
 *
 * Said in a sentence rather than drawn as an illustration with a heading: on a
 * configuration screen "nothing here yet" is a fact, not an event, and the page
 * already told you what the section is for.
 */
export function PageEmpty({ children }: { children: React.ReactNode }) {
  return <p className="mt-4 text-muted-foreground text-sm">{children}</p>;
}
