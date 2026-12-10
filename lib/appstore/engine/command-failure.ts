/**
 * Condense a failed child process's output into a short, truthful message.
 *
 * npm prints `npm warn ...` lines first (unknown config, deprecations), and the
 * real failure comes last. Taking the first 400 characters therefore showed the
 * warning and hid the error. This drops warning noise, prefers lines that look
 * like failures, and keeps the END of the output.
 */
const WARN_LINE = /^\s*npm\s+(?:warn|notice)\b/i;
const FAILURE_LINE = /FAIL|ERROR|Error|exit/;

export function summarizeCommandFailure(
  result: { stdout?: string; stderr?: string },
  options: { logPath?: string | null; maxChars?: number } = {},
): string {
  const maxChars = options.maxChars ?? 400;
  const clean = (text: string | undefined) => (text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() && !WARN_LINE.test(line));
  const stderr = clean(result.stderr);
  const lines = stderr.length > 0 ? stderr : clean(result.stdout);
  const failing = lines.filter((line) => FAILURE_LINE.test(line));
  // Failure lines when there are any, plus whatever followed the last of them
  // is usually a stack frame; keep the tail of the failure-only view.
  const picked = failing.length > 0 ? failing : lines;
  let text = picked.join('\n').trim();
  if (text.length > maxChars) text = `...${text.slice(text.length - maxChars + 3)}`;
  if (!text) text = 'no output';
  return options.logPath ? `${text} (full log: ${options.logPath})` : text;
}
