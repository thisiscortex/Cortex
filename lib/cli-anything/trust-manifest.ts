import { createHash } from 'node:crypto';
import type { TrustedCliAnythingTool } from './types';

export const CLI_ANYTHING_UPSTREAM_REPOSITORY = 'https://github.com/HKUDS/CLI-Anything.git';
export const CLI_ANYTHING_UPSTREAM_REVISION = '34f519533bc175d2fe287ab8316b0dd99bb9cc43';

export const TRUSTED_CLI_ANYTHING_TOOLS: readonly TrustedCliAnythingTool[] = [
  {
    id: 'blender',
    displayName: 'Blender',
    description: 'Stateful 3D scene editing, preview and rendering through Blender background mode.',
    category: '3d',
    version: '1.0.0',
    sourceRevision: CLI_ANYTHING_UPSTREAM_REVISION,
    subdirectory: 'blender/agent-harness',
    packageName: 'cli-anything-blender',
    moduleName: 'blender',
    entryPoint: 'cli-anything-blender',
    skillRelativePath: 'cli_anything/blender/skills/SKILL.md',
    requires: 'Blender 4.2 or newer for real rendering and export.',
    capabilities: { json: 'verified', repl: true, dryRun: true, undoRedo: true, preview: 'live-v1' },
    license: 'Apache-2.0',
  },
  {
    id: 'openrefine',
    displayName: 'OpenRefine',
    description: 'Project import, operation-history cleaning, row inspection and export through the local OpenRefine API.',
    category: 'database',
    version: '1.0.1',
    sourceRevision: CLI_ANYTHING_UPSTREAM_REVISION,
    subdirectory: 'openrefine/agent-harness',
    packageName: 'cli-anything-openrefine',
    moduleName: 'openrefine',
    entryPoint: 'cli-anything-openrefine',
    skillRelativePath: 'cli_anything/openrefine/skills/SKILL.md',
    requires: 'OpenRefine 3.10 or newer running on the local machine.',
    capabilities: { json: 'verified', repl: true, dryRun: false, undoRedo: true, preview: 'none' },
    license: 'Apache-2.0',
  },
  {
    id: 'mermaid',
    displayName: 'Mermaid',
    description: 'Create and inspect Mermaid diagram state and renderer URLs from structured CLI commands.',
    category: 'diagrams',
    version: '1.0.0',
    sourceRevision: CLI_ANYTHING_UPSTREAM_REVISION,
    subdirectory: 'mermaid/agent-harness',
    packageName: 'cli-anything-mermaid',
    moduleName: 'mermaid',
    entryPoint: 'cli-anything-mermaid',
    skillRelativePath: 'cli_anything/mermaid/skills/SKILL.md',
    requires: 'Python 3.10 or newer. Rendering URLs may require network access.',
    capabilities: { json: 'verified', repl: true, dryRun: false, undoRedo: false, preview: 'none' },
    license: 'Apache-2.0',
  },
] as const;

export const CLI_ANYTHING_TRUST_MANIFEST_SHA256 = createHash('sha256')
  .update(JSON.stringify(TRUSTED_CLI_ANYTHING_TOOLS))
  .digest('hex');

export function trustedCliAnythingTool(id: string): TrustedCliAnythingTool | null {
  return TRUSTED_CLI_ANYTHING_TOOLS.find((tool) => tool.id === id) ?? null;
}
