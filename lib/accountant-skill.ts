import fs from 'fs';
import path from 'path';
import { accountantScope } from './accountant-scope';
import { ACCOUNTANT_SKILL_FILE } from './paths';
import { getAccountantConfigSnapshot } from './accountant-config';
import { listWhatsAppAccounts } from './messengers/whatsapp-accounts';
import { resolveMessengerRuntime } from './messengers/runtime';

const MAX_SKILL_CHARS = 128 * 1024;

export interface AccountantSkillSnapshot {
  path: string;
  content: string;
  size: number;
  updatedAt: string | null;
  companyCopiesUpdated?: number;
}

export function getAccountantSkillSnapshot(): AccountantSkillSnapshot {
  ensureCanonicalSkill();
  const content = fs.readFileSync(ACCOUNTANT_SKILL_FILE, 'utf8');
  const stat = fs.statSync(ACCOUNTANT_SKILL_FILE);
  return {
    path: ACCOUNTANT_SKILL_FILE,
    content,
    size: Buffer.byteLength(content, 'utf8'),
    updatedAt: stat.mtime.toISOString(),
  };
}

export function saveAccountantSkill(content: unknown): AccountantSkillSnapshot {
  const markdown = validateSkillContent(content);
  ensureCanonicalSkill();
  fs.mkdirSync(path.dirname(ACCOUNTANT_SKILL_FILE), { recursive: true });
  const tempFile = `${ACCOUNTANT_SKILL_FILE}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tempFile, markdown, 'utf8');
    fs.renameSync(tempFile, ACCOUNTANT_SKILL_FILE);
  } catch (error) {
    try { fs.unlinkSync(tempFile); } catch { /* temp file may not exist */ }
    throw error;
  }

  const snapshot = getAccountantSkillSnapshot();
  return {
    ...snapshot,
    companyCopiesUpdated: syncAccountantSkillToCompanyWorkspaces(markdown),
  };
}

function validateSkillContent(content: unknown): string {
  if (typeof content !== 'string') throw new Error('Skill Markdown content must be a string.');
  const markdown = content.endsWith('\n') ? content : `${content}\n`;
  if (!markdown.trim()) throw new Error('Skill Markdown cannot be empty.');
  if (markdown.length > MAX_SKILL_CHARS) throw new Error('Skill Markdown is too large.');
  if (!/^---\s*[\s\S]*?\bname:\s*whatsapp-accountant\b[\s\S]*?---/m.test(markdown)) {
    throw new Error('Skill Markdown must keep the frontmatter name: whatsapp-accountant.');
  }
  return markdown;
}

function syncAccountantSkillToCompanyWorkspaces(markdown: string): number {
  let updated = 0;

  for (const account of listWhatsAppAccounts()) {
    const scope = accountantScope(account.id);
    const companies = getAccountantConfigSnapshot(account.id).companies;
    for (const company of companies) {
      const skillFile = path.join(
        scope.companiesDir,
        company.slug,
        '.agents',
        'skills',
        'whatsapp-accountant',
        'SKILL.md',
      );
      try {
        fs.mkdirSync(path.dirname(skillFile), { recursive: true, mode: 0o700 });
        fs.writeFileSync(skillFile, markdown, { encoding: 'utf8', mode: 0o600 });
        updated += 1;
      } catch {
        // The canonical save succeeded. Existing bot config reloads will retry copies.
      }
    }
  }

  return updated;
}

function ensureCanonicalSkill(): void {
  if (fs.existsSync(ACCOUNTANT_SKILL_FILE)) return;
  const runtime = resolveMessengerRuntime('whatsapp-autoreply');
  const source = path.join(path.dirname(runtime.script), 'accountant', 'skills', 'whatsapp-accountant', 'SKILL.md');
  const markdown = fs.readFileSync(source, 'utf8');
  fs.mkdirSync(path.dirname(ACCOUNTANT_SKILL_FILE), { recursive: true, mode: 0o700 });
  fs.writeFileSync(ACCOUNTANT_SKILL_FILE, markdown, { encoding: 'utf8', mode: 0o600 });
}
