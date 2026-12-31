import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readReflexAccess, type ReflexAccess } from '@/lib/reflex-workspace/access';
import { contactNumbersByExactName, dialableNumber } from '../contacts';

/**
 * Who is ringing: the name on the call banner, its numbers in Contacts, and
 * whether one of them is on the trusted list. The label is information only.
 * Caller ID can be forged, so it grants nothing by itself.
 */
export interface InboundCaller {
  name: string;
  numbers: string[];
  trusted: boolean;
}

export interface BannerLine { text: string; x: number; y: number; w: number; h: number }

/** The name is the line directly above "From Your iPhone" (any language). */
export function bannerCallerName(lines: readonly BannerLine[]): string | null {
  const origin = lines.find((line) => /iphone/i.test(line.text));
  if (!origin) return null;
  const above = lines
    .filter((line) => line.y < origin.y && origin.y - line.y < 4 * origin.h && Math.abs(line.x - origin.x) < 0.15)
    .sort((a, b) => b.y - a.y);
  const name = above[0]?.text.trim() || '';
  return name && name.length <= 80 ? name : null;
}

function readBanner(): Promise<BannerLine[]> {
  const helper = [
    process.env.CORTEX_BANNER_TEXT_PATH,
    path.join(process.cwd(), 'native', 'macos-banner-text', 'build', 'cortex-banner-text'),
  ].find((candidate) => !!candidate && fs.existsSync(candidate));
  if (!helper) return Promise.resolve([]);
  return new Promise((resolve) => {
    execFile(helper, [], { encoding: 'utf8', timeout: 6_000 }, (error, stdout) => {
      if (error) return resolve([]);
      resolve(stdout.split('\n').flatMap((line) => {
        try { return line ? [JSON.parse(line) as BannerLine] : []; } catch { return []; }
      }));
    });
  });
}

export async function identifyInboundCaller(deps: {
  read?: () => Promise<BannerLine[]>;
  numbersFor?: (name: string) => Promise<string[]>;
  access?: () => ReflexAccess;
} = {}): Promise<InboundCaller | null> {
  const name = bannerCallerName(await (deps.read || readBanner)());
  if (!name) return null;
  // An unsaved caller shows as the number itself. "Maybe: X" is a guess made
  // from what the caller sent, so it is never looked up.
  const typed = /^\+?[\d\s().-]+$/.test(name) ? dialableNumber(name) : null;
  const guessed = /^(maybe|có thể|peut-être)\b/iu.test(name);
  const numbers = typed ? [typed] : guessed ? [] : await (deps.numbersFor || contactNumbersByExactName)(name);
  const trusted = (deps.access || readReflexAccess)().trustedNumbers;
  return { name, numbers, trusted: numbers.some((number) => trusted.includes(number)) };
}
