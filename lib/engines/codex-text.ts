export function humanizeToolJsonText(text: string): string {
  const parsed = parseToolJsonText(text);
  if (!parsed) return text;

  const args = parseArguments(parsed.arguments);
  const message = typeof args?.message === 'string' ? args.message.trim() : '';
  if (message) return message;

  const name = parsed.name.trim();
  if (!name) return text;
  return `The local model returned a tool request as plain text instead of using the tool protocol (${name}).`;
}

function parseToolJsonText(text: string): { name: string; arguments: unknown } | null {
  const trimmed = text.trim();
  const body = fencedJsonBody(trimmed) || trimmed;
  if (!body.startsWith('{') || !body.endsWith('}')) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.name !== 'string' || !obj.arguments) return null;
  return { name: obj.name, arguments: obj.arguments };
}

function fencedJsonBody(text: string): string | null {
  const match = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (!match) return null;
  const body = match[1].trim();
  return body || null;
}

function parseArguments(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}
