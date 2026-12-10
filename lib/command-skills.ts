import fs from 'fs';
import path from 'path';
import type { EngineKind } from './engines/types';
import {
  CLAUDE_SKILLS_DIR,
  CODEX_SKILLS_DIR,
  DATA_DIR,
  META_CODEX_SKILLS_DIR,
  STATE_DIR,
} from './paths';

export const COMMAND_SKILL_GENERATED_MARKER = '<!-- GENERATED: slash-command-skills; DO NOT EDIT MANUALLY -->';

const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CODE_COMMANDS = new Set(['code', 'debug', 'test', 'review', 'explain', 'optimize', 'refactor', 'documentation']);
const WEB_COMMANDS = new Set(['search', 'research', 'fact-check', 'sources']);

export interface CommandSkillDefinition {
  name: string;
  category: string;
  description: string;
  argumentHint: string;
  tags: string[];
  skillGoal?: string;
  skillWorkflow?: string[];
  clarifyWhen?: string[];
  deliverables?: string[];
  qualityChecks?: string[];
}

export const COMMAND_SKILLS_REGISTRY_FILE = resolveRegistryFile();

let registryCache: { path: string; mtimeMs: number; commands: CommandSkillDefinition[] } | null = null;

export function listCommandSkillDefinitions(): CommandSkillDefinition[] {
  const file = COMMAND_SKILLS_REGISTRY_FILE;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return [];
  }
  if (registryCache && registryCache.path === file && registryCache.mtimeMs === stat.mtimeMs) {
    return registryCache.commands;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const commands = Array.isArray(parsed) ? parsed.filter(isCommandSkillDefinition) : [];
    registryCache = { path: file, mtimeMs: stat.mtimeMs, commands };
    return commands;
  } catch {
    return [];
  }
}

export function lazyInstallCommandSkill(provider: EngineKind, message: string): void {
  if (provider !== 'claude' && provider !== 'codex' && provider !== 'meta' && provider !== 'local') return;
  const name = leadingSlashCommandName(message);
  if (!name) return;

  const command = listCommandSkillDefinitions().find((item) => item.name === name);
  if (!command) return;

  const targetRoot = provider === 'claude'
    ? CLAUDE_SKILLS_DIR
    : provider === 'meta'
      ? META_CODEX_SKILLS_DIR
      : CODEX_SKILLS_DIR;
  const skillDir = path.join(targetRoot, command.name);
  const skillFile = path.join(skillDir, 'SKILL.md');

  if (fs.existsSync(skillDir)) {
    const existing = fs.existsSync(skillFile) ? fs.readFileSync(skillFile, 'utf8') : '';
    if (!existing.includes(COMMAND_SKILL_GENERATED_MARKER)) return;
    fs.rmSync(skillDir, { recursive: true, force: true });
  }

  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(skillFile, renderCommandSkill(command), 'utf8');
}

export function renderCommandSkill(command: CommandSkillDefinition): string {
  const slash = `/${command.name}`;
  const workflow = [
    `Identify the user's ${command.argumentHint} from the message, attached files, clipboard context, or conversation.`,
    "Preserve the user's requested format, length, tone, and constraints.",
    'If required source content or key constraints are missing, ask for them directly.',
    'Return the requested result without mentioning this skill unless useful.',
  ];

  const extra: string[] = [];
  if (WEB_COMMANDS.has(command.name)) {
    extra.push('Current or source-sensitive information may require web verification; browse or cite sources when accuracy depends on freshness or attribution.');
  }
  if (CODE_COMMANDS.has(command.name)) {
    extra.push('For repository work, inspect the relevant files and existing project conventions before proposing or editing code.');
  }

  return `---
name: ${command.name}
description: ${yamlQuote(`Use when the user invokes ${slash} to ${command.description.toLowerCase()}.`)}
metadata:
  short-description: ${yamlQuote(command.description)}
---

${COMMAND_SKILL_GENERATED_MARKER}

# ${slash}

Use this skill when the user asks for \`${slash}\`.

Intent: ${command.description}.

Category: ${command.category}.

Workflow:
${workflow.map((step, index) => `${index + 1}. ${step}`).join('\n')}
${renderDetailedPlaybook(command)}
${extra.length ? `\nNotes:\n${extra.map((note) => `- ${note}`).join('\n')}\n` : ''}
`;
}

function renderDetailedPlaybook(command: CommandSkillDefinition): string {
  const sections = [
    command.skillGoal ? `Goal:\n${command.skillGoal}` : '',
    renderListSection('Skill workflow', command.skillWorkflow),
    renderListSection('Ask for clarification when', command.clarifyWhen),
    renderListSection('Deliver', command.deliverables),
    renderListSection('Quality checks', command.qualityChecks),
  ].filter(Boolean);

  if (!sections.length) return '';
  return `\nSkill playbook:\n\n${sections.join('\n\n')}\n`;
}

function renderListSection(title: string, items?: string[]): string {
  if (!items?.length) return '';
  return `${title}:\n${items.map((item) => `- ${item}`).join('\n')}`;
}

function resolveRegistryFile(): string {
  const stateCandidate = path.join(STATE_DIR, 'scripts', 'command-skills', 'registry.json');
  if (fs.existsSync(stateCandidate)) return stateCandidate;
  return path.join(DATA_DIR, 'scripts', 'command-skills', 'registry.json');
}

function leadingSlashCommandName(message: string): string | null {
  const match = /^\/([a-zA-Z0-9-]+)(?=\s|$)/.exec(message.trim());
  return match?.[1]?.toLowerCase() ?? null;
}

function isCommandSkillDefinition(value: unknown): value is CommandSkillDefinition {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const command = value as Partial<CommandSkillDefinition>;
  return (
    typeof command.name === 'string' &&
    NAME_PATTERN.test(command.name) &&
    typeof command.category === 'string' &&
    command.category.trim().length > 0 &&
    typeof command.description === 'string' &&
    command.description.trim().length > 0 &&
    typeof command.argumentHint === 'string' &&
    command.argumentHint.trim().length > 0 &&
    Array.isArray(command.tags) &&
    command.tags.every((tag) => typeof tag === 'string' && tag.trim().length > 0) &&
    optionalString(command.skillGoal) &&
    optionalStringArray(command.skillWorkflow) &&
    optionalStringArray(command.clarifyWhen) &&
    optionalStringArray(command.deliverables) &&
    optionalStringArray(command.qualityChecks)
  );
}

function optionalString(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && value.trim().length > 0);
}

function optionalStringArray(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim().length > 0));
}

function yamlQuote(value: string): string {
  return JSON.stringify(value);
}
