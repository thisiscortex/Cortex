#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const REGISTRY_FILE = path.join(process.cwd(), 'scripts', 'command-skills', 'registry.json');
const GENERATED_MARKER = '<!-- GENERATED: slash-command-skills; DO NOT EDIT MANUALLY -->';
const EXPECTED_COUNT = 90;
const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CODE_COMMANDS = new Set(['code', 'debug', 'test', 'review', 'explain', 'optimize', 'refactor', 'documentation']);
const WEB_COMMANDS = new Set(['search', 'research', 'fact-check', 'sources']);

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const validateOnly = args.has('--validate');
const help = args.has('--help') || args.has('-h');

if (help) {
  console.log(`Usage: node scripts/install-command-skills.mjs [--dry-run] [--validate]

Generates slash command skills from scripts/command-skills/registry.json.

Options:
  --dry-run    Validate and report what would be installed.
  --validate   Validate the registry without writing skill folders.
`);
  process.exit(0);
}

const registry = readRegistry();
validateRegistry(registry);

if (registry.length !== EXPECTED_COUNT) {
  fail(`Expected ${EXPECTED_COUNT} commands, found ${registry.length}.`);
}

const targets = [
  path.join(os.homedir(), '.claude', 'skills'),
  path.join(os.homedir(), '.codex', 'skills'),
];

if (validateOnly) {
  console.log(`Validated ${registry.length} slash command skills.`);
  process.exit(0);
}

if (dryRun) {
  console.log(`Dry run: ${registry.length} skills would be installed into:`);
  for (const target of targets) console.log(`- ${target}`);
  console.log('Sample skills:');
  for (const command of registry.slice(0, 5)) {
    console.log(`- /${command.name} (${command.category})`);
  }
  process.exit(0);
}

let written = 0;
for (const targetRoot of targets) {
  fs.mkdirSync(targetRoot, { recursive: true });
  for (const command of registry) {
    const skillDir = path.join(targetRoot, command.name);
    installSkill(skillDir, command);
    written += 1;
  }
}

console.log(`Installed ${registry.length} slash command skills into ${targets.length} providers (${written} folders written).`);

function readRegistry() {
  try {
    return JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'));
  } catch (error) {
    fail(`Could not read ${REGISTRY_FILE}: ${error.message}`);
  }
}

function validateRegistry(commands) {
  if (!Array.isArray(commands)) fail('Registry must be a JSON array.');

  const seen = new Set();
  for (const [index, command] of commands.entries()) {
    const label = `registry entry ${index + 1}`;
    if (!command || typeof command !== 'object' || Array.isArray(command)) {
      fail(`${label} must be an object.`);
    }

    requireString(command, 'name', label);
    requireString(command, 'category', label);
    requireString(command, 'description', label);
    requireString(command, 'argumentHint', label);
    optionalString(command, 'skillGoal', label);
    optionalStringArray(command, 'skillWorkflow', label);
    optionalStringArray(command, 'clarifyWhen', label);
    optionalStringArray(command, 'deliverables', label);
    optionalStringArray(command, 'qualityChecks', label);

    if (!NAME_PATTERN.test(command.name)) {
      fail(`${label} has invalid name "${command.name}". Use lowercase letters, digits, and hyphens only.`);
    }
    if (seen.has(command.name)) fail(`Duplicate command name "${command.name}".`);
    seen.add(command.name);

    if (!Array.isArray(command.tags) || command.tags.some((tag) => typeof tag !== 'string' || !tag.trim())) {
      fail(`${label} must include non-empty string tags.`);
    }
  }
}

function requireString(command, key, label) {
  if (typeof command[key] !== 'string' || !command[key].trim()) {
    fail(`${label} is missing required string field "${key}".`);
  }
}

function optionalString(command, key, label) {
  if (command[key] !== undefined && (typeof command[key] !== 'string' || !command[key].trim())) {
    fail(`${label} has invalid optional string field "${key}".`);
  }
}

function optionalStringArray(command, key, label) {
  if (command[key] === undefined) return;
  if (!Array.isArray(command[key]) || command[key].some((item) => typeof item !== 'string' || !item.trim())) {
    fail(`${label} has invalid optional string array field "${key}".`);
  }
}

function installSkill(skillDir, command) {
  if (fs.existsSync(skillDir)) {
    const skillFile = path.join(skillDir, 'SKILL.md');
    const existing = fs.existsSync(skillFile) ? fs.readFileSync(skillFile, 'utf8') : '';
    if (!existing.includes(GENERATED_MARKER)) {
      fail(`Refusing to overwrite non-generated skill folder: ${skillDir}`);
    }
    fs.rmSync(skillDir, { recursive: true, force: true });
  }

  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), renderSkill(command), 'utf8');
}

function renderSkill(command) {
  const slash = `/${command.name}`;
  const workflow = [
    `Identify the user's ${command.argumentHint} from the message, attached files, clipboard context, or conversation.`,
    "Preserve the user's requested format, length, tone, and constraints.",
    'If required source content or key constraints are missing, ask for them directly.',
    'Return the requested result without mentioning this skill unless useful.',
  ];

  const extra = [];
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

${GENERATED_MARKER}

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

function renderDetailedPlaybook(command) {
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

function renderListSection(title, items) {
  if (!items?.length) return '';
  return `${title}:\n${items.map((item) => `- ${item}`).join('\n')}`;
}

function yamlQuote(value) {
  return JSON.stringify(value);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
