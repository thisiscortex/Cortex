/*
 * NOT a port. Upstream's kit has no collapsible, so this is written here in
 * its house style, on the same Base UI primitives the ported components use
 * (@base-ui/react, already a dependency of this app).
 *
 * It exists for one job: the settings page has a handful of controls a person
 * needs and a dozen a deployment needs, and putting all of them on one surface
 * made the page unreadable. This is the seam between the two.
 */
'use client';

import type * as React from 'react';
import { Collapsible as CollapsiblePrimitive } from '@base-ui/react/collapsible';
import { IconChevronRight } from '@tabler/icons-react';

import { cn } from '../lib/cn';

/**
 * A titled group that starts closed.
 *
 * `<summary>`-style semantics come from Base UI: the trigger is a real button
 * that owns `aria-expanded` and the panel's id, so the group is one stop for a
 * screen reader rather than a heading and some text that happen to be nearby.
 */
export function Collapsible({
  children,
  className,
  summary,
  title,
}: {
  children: React.ReactNode;
  className?: string;
  /** One line, shown next to the title while closed. Says what is inside. */
  summary?: string;
  title: string;
}) {
  return (
    <CollapsiblePrimitive.Root className={cn('mt-8', className)}>
      <CollapsiblePrimitive.Trigger className="group flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-foreground/5">
        <IconChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]:rotate-90" />
        <span className="font-bold text-lg">{title}</span>
        {summary ? <span className="truncate text-muted-foreground text-xs">{summary}</span> : null}
      </CollapsiblePrimitive.Trigger>
      <CollapsiblePrimitive.Panel className="px-2">{children}</CollapsiblePrimitive.Panel>
    </CollapsiblePrimitive.Root>
  );
}
