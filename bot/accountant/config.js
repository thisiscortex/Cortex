'use strict';

const fs = require('fs');
const path = require('path');
const { validateCronExpression } = require('./cron');
const { normalizeCurrency } = require('./currencies');
const { LEDGER_HEADER, buildAgentsPrompt } = require('./prompt');

const ACCOUNTANT_SKILL_SOURCE = path.join(__dirname, 'skills', 'whatsapp-accountant');

const REQUIRED_HEADERS = [
  'group_id',
  'company_slug',
  'company_name',
  'language',
  'employees',
  'reminder_cron',
  'reminder_prompt',
];

function createAccountantConfigLoader({ whatsappCwd, accountantSkillSource = ACCOUNTANT_SKILL_SOURCE, logEvent = () => {} }) {
  const configDir = path.join(whatsappCwd, 'config');
  const configFile = path.join(configDir, 'companies.csv');
  const reportedErrors = new Set();
  let lastSummary = {
    exists: false,
    validCompanies: 0,
    errors: [],
    configFile,
  };

  function reportConfigError(reason, data = {}, stat = null, errors = null) {
    const key = `${stat?.mtimeMs || 'missing'}:${reason}:${data.row || ''}:${data.groupId || ''}:${data.companySlug || ''}:${data.value || ''}`;
    if (!reportedErrors.has(key)) {
      reportedErrors.add(key);
      logEvent('config_error', { source: 'accountant_config', reason, configFile, ...data });
    }
    if (errors) errors.push({ reason, ...data });
  }

  function load() {
    fs.mkdirSync(configDir, { recursive: true });

    let stat;
    let text;
    try {
      stat = fs.statSync(configFile);
      text = fs.readFileSync(configFile, 'utf8');
    } catch (err) {
      const errors = [];
      if (err?.code === 'ENOENT') {
        reportConfigError('missing_csv', {}, null, errors);
      } else {
        reportConfigError('read_failed', { error: err.message }, null, errors);
      }
      lastSummary = { exists: false, validCompanies: 0, errors, configFile };
      return makeConfig([], lastSummary);
    }

    const errors = [];
    let rows;
    try {
      rows = parseCsv(text);
    } catch (err) {
      reportConfigError('parse_failed', { error: err.message }, stat, errors);
      lastSummary = { exists: true, validCompanies: 0, errors, configFile };
      return makeConfig([], lastSummary);
    }

    rows = rows.filter((row) => row.some((cell) => String(cell || '').trim()));
    if (rows.length === 0) {
      reportConfigError('empty_csv', {}, stat, errors);
      lastSummary = { exists: true, validCompanies: 0, errors, configFile };
      return makeConfig([], lastSummary);
    }

    const headers = rows[0].map((header) => String(header || '').replace(/^\uFEFF/, '').trim());
    const missingHeaders = REQUIRED_HEADERS.filter((header) => !headers.includes(header));
    if (missingHeaders.length) {
      reportConfigError('missing_headers', { headers: missingHeaders.join(',') }, stat, errors);
      lastSummary = { exists: true, validCompanies: 0, errors, configFile };
      return makeConfig([], lastSummary);
    }

    const companies = [];
    const seenGroups = new Set();
    const seenSlugs = new Set();
    for (let i = 1; i < rows.length; i += 1) {
      const rowNumber = i + 1;
      const row = rows[i];
      if (!row.some((cell) => String(cell || '').trim())) continue;
      if (row.length !== headers.length) {
        reportConfigError('column_count_mismatch', { row: rowNumber, expected: headers.length, actual: row.length }, stat, errors);
        continue;
      }

      const raw = {};
      headers.forEach((header, index) => {
        raw[header] = String(row[index] || '').trim();
      });

      const groupId = raw.group_id;
      const slug = raw.company_slug;
      if (!groupId.endsWith('@g.us')) {
        reportConfigError('invalid_group_id', { row: rowNumber, groupId }, stat, errors);
        continue;
      }
      if (!/^[a-z0-9-]+$/.test(slug)) {
        reportConfigError('invalid_company_slug', { row: rowNumber, companySlug: slug }, stat, errors);
        continue;
      }
      if (seenGroups.has(groupId)) {
        reportConfigError('duplicate_group_id', { row: rowNumber, groupId }, stat, errors);
        continue;
      }
      if (seenSlugs.has(slug)) {
        reportConfigError('duplicate_company_slug', { row: rowNumber, companySlug: slug }, stat, errors);
        continue;
      }

      const cron = raw.reminder_cron;
      const cronValidation = validateCronExpression(cron);
      if (!cronValidation.ok) {
        reportConfigError('invalid_reminder_cron', { row: rowNumber, groupId, companySlug: slug, value: cron, error: cronValidation.error }, stat, errors);
        continue;
      }

      const employeePhones = [];
      for (const rawPhone of raw.employees.split(';')) {
        const normalized = normalizePhone(rawPhone);
        if (!normalized || !/^\d{5,15}$/.test(normalized)) {
          if (rawPhone.trim()) {
            reportConfigError('invalid_employee_phone', { row: rowNumber, groupId, companySlug: slug, value: rawPhone.trim() }, stat, errors);
          }
          continue;
        }
        if (!employeePhones.includes(normalized)) employeePhones.push(normalized);
      }

      const company = {
        groupId,
        slug,
        companySlug: slug,
        companyName: raw.company_name || slug,
        language: raw.language || 'en',
        currency: normalizeCurrency(raw.currency) || '',
        employeePhones,
        employeeSet: new Set(employeePhones),
        reminderCron: cron,
        reminderPrompt: raw.reminder_prompt || 'Ask the group if anyone has new bills or receipts to submit',
        respondToMentions: parseBoolean(raw.respond_to_mentions, true),
        autoCorrectOldRecords: parseBoolean(raw.auto_correct_old_records, true),
        reportTemplateUrl: normalizeSpreadsheetUrl(raw.report_template_url),
        accountCodesUrl: normalizeSpreadsheetUrl(raw.account_codes_url),
        provider: ['claude', 'codex', 'grok', 'antigravity', 'meta'].includes(raw.provider) ? raw.provider : '',
        workdir: path.join(whatsappCwd, 'companies', slug),
      };
      company.agentsPath = path.join(company.workdir, 'AGENTS.md');
      company.ledgerPath = path.join(company.workdir, 'ledger.csv');
      company.receiptsInboxDir = path.join(company.workdir, 'receipts', 'inbox');
      company.receiptsRecordedDir = path.join(company.workdir, 'receipts', 'recorded');
      company.backupsDir = path.join(company.workdir, 'backups');
      company.accountantSkillDir = path.join(company.workdir, '.agents', 'skills', 'whatsapp-accountant');

      try {
        bootstrapCompanyWorkspace(company, fs.existsSync(accountantSkillSource) ? accountantSkillSource : ACCOUNTANT_SKILL_SOURCE);
      } catch (err) {
        reportConfigError('workspace_bootstrap_failed', { row: rowNumber, groupId, companySlug: slug, error: err.message }, stat, errors);
        continue;
      }

      seenGroups.add(groupId);
      seenSlugs.add(slug);
      companies.push(company);
    }

    lastSummary = { exists: true, validCompanies: companies.length, errors, configFile };
    return makeConfig(companies, lastSummary);
  }

  function getStateExtra() {
    if (!lastSummary.exists) {
      return {
        accountant: {
          status: 'not_configured',
          validCompanies: 0,
          configFile,
        },
      };
    }
    if (lastSummary.validCompanies === 0) {
      return {
        accountant: {
          status: 'config_error',
          validCompanies: 0,
          configFile,
          errors: lastSummary.errors.slice(-5),
        },
      };
    }
    return {
      accountant: {
        status: 'ready',
        validCompanies: lastSummary.validCompanies,
        configFile,
        errors: lastSummary.errors.slice(-5),
      },
    };
  }

  return {
    load,
    getStateExtra,
    configFile,
  };
}

function makeConfig(companies, summary) {
  const byGroup = new Map(companies.map((company) => [company.groupId, company]));
  return {
    companies,
    summary,
    companyForGroup(groupId) {
      return byGroup.get(groupId) || null;
    },
    isEmployee(company, contactIdOrPhone) {
      return company.employeeSet.has(normalizePhone(contactIdOrPhone));
    },
  };
}

function bootstrapCompanyWorkspace(company, accountantSkillSource = ACCOUNTANT_SKILL_SOURCE) {
  fs.mkdirSync(company.receiptsInboxDir, { recursive: true });
  fs.mkdirSync(company.receiptsRecordedDir, { recursive: true });
  fs.mkdirSync(company.backupsDir, { recursive: true });
  fs.rmSync(company.accountantSkillDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(company.accountantSkillDir), { recursive: true });
  if (fs.statSync(accountantSkillSource).isFile()) {
    fs.mkdirSync(company.accountantSkillDir, { recursive: true });
    fs.copyFileSync(accountantSkillSource, path.join(company.accountantSkillDir, 'SKILL.md'));
  } else {
    fs.cpSync(accountantSkillSource, company.accountantSkillDir, { recursive: true });
  }
  fs.writeFileSync(company.agentsPath, `${buildAgentsPrompt(company).trim()}\n`);
  if (!fs.existsSync(company.ledgerPath)) {
    fs.writeFileSync(company.ledgerPath, `${LEDGER_HEADER}\n`);
  }
}

function normalizePhone(value) {
  return String(value || '').replace(/@c\.us$/i, '').replace(/\D/g, '');
}

function parseBoolean(value, fallback) {
  if (typeof value === 'boolean') return value;
  const text = String(value || '').trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(text)) return true;
  if (['false', '0', 'no', 'off'].includes(text)) return false;
  return fallback;
}

function normalizeSpreadsheetUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const spreadsheetId = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/)?.[1]
    || (/^[a-zA-Z0-9_-]{20,}$/.test(raw) ? raw : '');
  if (/^local:[a-f0-9]{64}$/.test(raw)) return raw;
  const gid = raw.match(/(?:[?&#])gid=(\d+)/)?.[1];
  return spreadsheetId ? `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit${gid ? '#gid='+gid : ''}` : '';
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (field.length === 0) {
        inQuotes = true;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      continue;
    }
    if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    if (ch === '\r') {
      if (text[i + 1] === '\n') continue;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += ch;
  }

  if (inQuotes) throw new Error('unterminated quoted field');
  row.push(field);
  rows.push(row);
  return rows;
}

module.exports = {
  createAccountantConfigLoader,
  normalizePhone,
  parseCsv,
};
