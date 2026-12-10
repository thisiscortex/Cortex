import fs from 'node:fs';
import path from 'node:path';
import { TRUSTED_CLI_ANYTHING_TOOLS } from './trust-manifest';
import { cliAnythingReleasesRoot, resolveInsideCliAnything } from './paths';
import { readCliAnythingReceipt } from './store';

export interface InstalledCliAnythingSkill {
  toolId: string;
  file: string;
}

export function installedCliAnythingSkills(): InstalledCliAnythingSkill[] {
  const skills: InstalledCliAnythingSkill[] = [];
  for (const tool of TRUSTED_CLI_ANYTHING_TOOLS) {
    const receipt = readCliAnythingReceipt(tool.id);
    if (!receipt?.skillRelativePath) continue;
    try {
      const file = resolveInsideCliAnything(cliAnythingReleasesRoot(tool.id), receipt.receiptId, receipt.skillRelativePath);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) continue;
      skills.push({ toolId: tool.id, file });
    } catch { /* broken receipts contribute no guide */ }
  }
  return skills;
}

export function findInstalledSkillSource(environmentRoot: string, moduleName: string): string | null {
  const suffix = path.join('cli_anything', moduleName, 'skills', 'SKILL.md');
  const roots = process.platform === 'win32'
    ? [path.join(environmentRoot, 'Lib', 'site-packages')]
    : fs.existsSync(path.join(environmentRoot, 'lib'))
      ? fs.readdirSync(path.join(environmentRoot, 'lib'), { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name.startsWith('python'))
        .map((entry) => path.join(environmentRoot, 'lib', entry.name, 'site-packages'))
      : [];
  for (const root of roots) {
    const candidate = path.join(root, suffix);
    try {
      const stat = fs.lstatSync(candidate);
      if (stat.isFile() && !stat.isSymbolicLink() && stat.size <= 64 * 1024) return candidate;
    } catch { /* try next */ }
  }
  return null;
}
