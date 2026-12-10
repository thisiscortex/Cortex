/*
 * Ported from CopilotKit/openbot, commit 6826e11afd52f03c30af2d873203792acad95f63 (MIT).
 * Upstream path: app/src/components/ui/empty.tsx
 *
 * The media and content slots are left out: nothing in this dashboard draws an
 * icon or a call to action inside an empty state yet, and unused exports read
 * as options that were considered rather than parts nobody has needed.
 */
'use client';

import type * as React from 'react';

import { cn } from '../lib/cn';

function Empty({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 text-balance rounded-xl border-dashed p-6 text-center',
        className,
      )}
      data-slot="empty"
      {...props}
    />
  );
}

function EmptyHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn('flex max-w-sm flex-col items-center gap-2', className)}
      data-slot="empty-header"
      {...props}
    />
  );
}

function EmptyTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn('font-heading font-medium text-sm tracking-tight', className)}
      data-slot="empty-title"
      {...props}
    />
  );
}

function EmptyDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'text-muted-foreground text-sm/relaxed [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary',
        className,
      )}
      data-slot="empty-description"
      {...props}
    />
  );
}

export { Empty, EmptyDescription, EmptyHeader, EmptyTitle };
