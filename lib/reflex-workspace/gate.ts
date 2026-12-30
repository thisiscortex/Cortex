import { loadSettings } from '@/lib/settings';
import { readReflexAccess, workspacesFor } from './access';
import { checkFields, claimPublicTurn, readPublicDefinition, runPublicTurn, type PublicField } from './public-turn';
import { ReflexWorkspaceError } from './roles';
import { readReflexWorkspaces, type ReflexWorkspaceRecord } from './store';

export interface PublicReflex {
  workspace: ReflexWorkspaceRecord;
  fields: readonly PublicField[];
}

/** What a stranger may be offered: marked public, switched on, and has a PUBLIC.md. */
export function publicReflexes(): PublicReflex[] {
  const enabled = loadSettings().resumeSubscriberProviders;
  return workspacesFor('public', readReflexWorkspaces(), readReflexAccess())
    .filter((workspace) => enabled[workspace.provider] === true)
    .flatMap((workspace) => {
      const definition = readPublicDefinition(workspace.cwd);
      return definition ? [{ workspace, fields: definition.fields }] : [];
    });
}

/** The only way a stranger's words reach a model. `sender` is what the daily limit counts. */
export async function askPublicReflex(workspace: ReflexWorkspaceRecord, sender: string, fields: unknown): Promise<string> {
  const definition = readPublicDefinition(workspace.cwd);
  if (!definition) throw new ReflexWorkspaceError('This Reflex is not set up for the public.', 409);
  const values = checkFields(definition, fields);
  const release = claimPublicTurn(sender);
  try {
    return await runPublicTurn({ definition, values });
  } finally {
    release();
  }
}
