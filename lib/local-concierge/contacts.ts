import { execFile } from 'node:child_process';

/**
 * Turns a name into one dialable number from macOS Contacts. The whole address
 * book is read and filtered here; only the matches leave this module.
 */

export interface ContactNumber { name: string; phone: string }
export type ContactResolution =
  | { status: 'one'; contact: ContactNumber }
  | { status: 'many'; matches: ContactNumber[] }
  | { status: 'none' };

interface RawContact { name: string; phones: { label: string; value: string }[] }
export type ContactReader = () => Promise<RawContact[]>;

const MAX_MATCHES = 5;
const HONORIFIC = /^(?:anh|chị|em|cô|chú|bác|ông|bà|mr|mrs|ms)\.?\s+/iu;

const PROGRAM = `
function run() {
  const people = Application('Contacts').people;
  const names = people.name();
  const labels = people.phones.label();
  const values = people.phones.value();
  return JSON.stringify(names.map((name, i) => ({
    name: name || '',
    phones: (values[i] || []).map((value, j) => ({ label: (labels[i] || [])[j] || '', value: value || '' })),
  })));
}`;

const readContacts: ContactReader = () => new Promise((resolve, reject) => {
  execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', PROGRAM], {
    encoding: 'utf8', timeout: 20_000, maxBuffer: 16 * 1024 * 1024,
  }, (error, stdout) => {
    const unavailable = () => reject(Object.assign(
      new Error('Cortex could not read Contacts. Allow it in System Settings > Privacy & Security.'),
      { code: 'local_concierge_contacts_unavailable' },
    ));
    if (error) return unavailable();
    try { resolve(JSON.parse(stdout.trim()) as RawContact[]); } catch { unavailable(); }
  });
});

const fold = (text: string) => text.normalize('NFC').toLocaleLowerCase('vi').replace(/\s+/g, ' ').trim();
const plain = (text: string) => fold(text).normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');

/** E.164, or a Vietnamese local number. Anything else has no certain country. */
export function dialableNumber(value: string): string | null {
  const compact = value.replace(/[\s().\-\u00a0\u202a-\u202e]/g, '');
  const phone = compact.startsWith('00') ? `+${compact.slice(2)}`
    : /^0\d{9}$/.test(compact) ? `+84${compact.slice(1)}` : compact;
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
}

/** The mobile number when exactly one is labelled so; otherwise every number. */
function numbersOf(contact: RawContact): ContactNumber[] {
  const usable = contact.phones.flatMap((entry) => {
    const phone = dialableNumber(entry.value);
    return phone ? [{ phone, mobile: /mobile|iphone|di động/i.test(entry.label) }] : [];
  });
  const mobiles = new Set(usable.filter((entry) => entry.mobile).map((entry) => entry.phone));
  const phones = mobiles.size === 1 ? [...mobiles] : [...new Set(usable.map((entry) => entry.phone))];
  return phones.map((phone) => ({ name: contact.name, phone }));
}

export async function resolveContactNumber(
  query: string,
  read: ContactReader = readContacts,
): Promise<ContactResolution> {
  const full = fold(query);
  if (!full) return { status: 'none' };
  const contacts = await read();
  const queries = [full, full.replace(HONORIFIC, '')];
  // Strictest first, so "Minh" never loses to "Minh Anh" or to "Mình".
  const rules: ((name: string, wanted: string) => boolean)[] = [
    (name, wanted) => fold(name) === wanted,
    (name, wanted) => ` ${fold(name)} `.includes(` ${wanted} `),
    (name, wanted) => plain(name) === plain(wanted),
    (name, wanted) => ` ${plain(name)} `.includes(` ${plain(wanted)} `),
  ];
  for (const rule of rules) {
    for (const wanted of queries) {
      const matches = contacts.filter((contact) => rule(contact.name, wanted)).flatMap(numbersOf);
      const unique = [...new Map(matches.map((match) => [match.phone, match])).values()];
      if (unique.length === 1) return { status: 'one', contact: unique[0]! };
      if (unique.length > 1) return { status: 'many', matches: unique.slice(0, MAX_MATCHES) };
    }
  }
  return { status: 'none' };
}

/**
 * Every number of the one contact with exactly this name. Two contacts of the
 * same name give nothing: which one is calling cannot be known.
 */
export async function contactNumbersByExactName(
  name: string,
  read: ContactReader = readContacts,
): Promise<string[]> {
  const wanted = fold(name);
  if (!wanted) return [];
  const matches = (await read()).filter((contact) => fold(contact.name) === wanted);
  if (matches.length !== 1) return [];
  return [...new Set(matches[0]!.phones.flatMap((entry) => dialableNumber(entry.value) ?? []))];
}
