import fs from 'node:fs';
import path from 'node:path';
import { accountantScope } from '../accountant-scope';
import type { AccountantCompany } from '../accountant-config';

// A Drive ID is the authority boundary. A different gid is still the same file.
export function assertSeparate(id: string, companies: AccountantCompany[]) {
  const sources = companies.flatMap((c) => [c.reportTemplateUrl, c.accountCodesUrl]);
  if (sources.some((url) => url?.split('/d/')[1]?.split('/')[0] === id))
    throw Error('This spreadsheet is a read-only template. Select a separate file.');
}
export function guardTemplateChange(
  account: string,
  before: AccountantCompany | undefined,
  after?: AccountantCompany,
) {
  if (
    !before ||
    (before.slug === after?.slug &&
      before.groupId === after.groupId &&
      before.reportTemplateUrl === after.reportTemplateUrl &&
      before.accountCodesUrl === after.accountCodesUrl)
  )
    return;
  const file = path.join(accountantScope(account).runDir, 'config', 'templates', before.slug, 'state.json');
  if (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).book.pending)
    throw Error('Resolve pending report synchronization before changing the template.');
}
