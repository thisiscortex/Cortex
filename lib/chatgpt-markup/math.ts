/**
 * ChatGPT writes formulas as `\[ … \]`, `\( … \)` or `$$ … $$`. Markdown would eat the
 * backslashes, so each formula becomes a raw `<math>` element before the text is parsed.
 * Code fences and inline code are left exactly as written.
 */
const CODE = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)/;
const MAX_FORMULA = 4000;

const wrap = (formula: string, block: boolean) => {
  const body = formula.trim();
  return !body || body.length > MAX_FORMULA || body.includes('</math') ? null : block ? `\n\n<math display="block">${body}</math>\n\n` : `<math>${body}</math>`;
};

export function markMath(text: string): string {
  if (!/\\[[(]|\$\$/.test(text)) return text;
  return text.split(CODE).map((part, index) => index % 2 ? part : part
    .replace(/\\\[([\s\S]+?)\\\]/g, (all, body: string) => wrap(body, true) ?? all)
    .replace(/\$\$([\s\S]+?)\$\$/g, (all, body: string) => wrap(body, true) ?? all)
    .replace(/\\\(([\s\S]+?)\\\)/g, (all, body: string) => wrap(body, false) ?? all)).join('');
}
