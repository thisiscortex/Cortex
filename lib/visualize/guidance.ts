import os from 'os';
import fs from 'fs';
import path from 'path';
import { CODEX_HOME_DIR } from '../paths';

/**
 * Where Codex should write `visualize{…}` fragments so Cortex can render them.
 *
 * Cortex registers files inside the user's home, the per-user temporary
 * directory, or user-owned files in `/tmp` (`lib/visualize/resolve.ts`).
 * Codex's own skill leaves the location to the model and expects a
 * thread-scoped directory Cortex does not provide, so name one exactly instead
 * of hoping the model lands on an accepted root.
 */
export function visualizeDirectory(tmpdir: string = os.tmpdir()): string {
  return path.join(tmpdir, 'cortex-visualize');
}

export function visualizeGuidance(tmpdir: string = os.tmpdir()): string {
  const directory = visualizeDirectory(tmpdir);
  if (process.platform === 'win32') return [
    'Cortex visualizations: Cortex renders a `visualize{…}` reference only when its file is inside the user\'s home folder or',
    `the per-user temporary folder. When you write a visualization fragment, save it as \`${path.join(directory, '<title>.html')}\``,
    '(create the folder first) and reference that absolute path. If that folder is not writable, use a folder under the user\'s home directory.',
    'Any other location shows the raw reference instead of the visualization.',
  ].join(' ');
  return [
    'Cortex visualizations: Cortex renders a `visualize{…}` reference only when its file is inside the user\'s home folder,',
    `the per-user temporary folder or /tmp. When you write a visualization fragment, save it as \`${path.join(directory, '<title>.html')}\``,
    '(create the folder first) and reference that absolute path. If that folder is not writable, use /tmp or a folder under the',
    'working directory. Any other location shows the raw reference instead of the visualization.',
  ].join(' ');
}

/**
 * Whether a turn should carry the guidance: the Codex visualize plugin is
 * installed (the model can be offered the skill at all) and
 * `CORTEX_VISUALIZE_GUIDANCE=0` has not switched it off. Fixtures that compare
 * exact developer instructions set that variable so they do not depend on the
 * plugins installed on the machine running them.
 */
export function visualizeGuidanceEnabled(home: string = CODEX_HOME_DIR): boolean {
  return process.env.CORTEX_VISUALIZE_GUIDANCE !== '0' && visualizeSkillInstalled(home);
}

/** True when a Codex visualize plugin is installed. */
export function visualizeSkillInstalled(home: string = CODEX_HOME_DIR): boolean {
  return ['openai-curated-remote', 'openai-bundled', 'openai-primary-runtime'].some((provider) => {
    try {
      return fs.readdirSync(path.join(home, 'plugins', 'cache', provider, 'visualize')).length > 0;
    } catch {
      return false;
    }
  });
}

/** Appends the visualization guidance to a Codex host prompt. */
export function withVisualizeGuidance(systemPrompt: string | undefined, tmpdir?: string): string {
  return [systemPrompt, visualizeGuidance(tmpdir)].filter(Boolean).join('\n\n');
}
