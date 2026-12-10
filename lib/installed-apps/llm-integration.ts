export interface InstalledAppLlmIntegration {
  usesCortexBridge: boolean;
  requestsDirectCredentials: boolean;
  callsDirectModelEndpoint: boolean;
  manualCredentialFallback: boolean;
  usesCortexNotifications: boolean;
  usesBrowserNotifications: boolean;
  directLlmBlocked: boolean;
  notificationBlocked: boolean;
  blocked: boolean;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripJavaScriptNonCode(source: string): string {
  let result = '';
  let state: 'code' | 'single' | 'double' | 'template' | 'line' | 'block' | 'regex' = 'code';
  let escaped = false;
  let regexClass = false;
  let previousSignificant = '';
  const regexPrefix = /[=(:,!\[\{;?+*\-~%^&|<>]/;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1] || '';
    if (state === 'line') {
      if (char === '\n') { state = 'code'; result += '\n'; }
      else result += ' ';
      continue;
    }
    if (state === 'block') {
      if (char === '*' && next === '/') { result += '  '; index += 1; state = 'code'; }
      else result += char === '\n' ? '\n' : ' ';
      continue;
    }
    if (state === 'single' || state === 'double' || state === 'template') {
      const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';
      result += char === '\n' ? '\n' : ' ';
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) state = 'code';
      continue;
    }
    if (state === 'regex') {
      result += char === '\n' ? '\n' : ' ';
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '[') regexClass = true;
      else if (char === ']') regexClass = false;
      else if (char === '/' && !regexClass) state = 'code';
      continue;
    }
    if (char === '/' && next === '/') { result += '  '; index += 1; state = 'line'; continue; }
    if (char === '/' && next === '*') { result += '  '; index += 1; state = 'block'; continue; }
    if (char === "'") { result += ' '; state = 'single'; continue; }
    if (char === '"') { result += ' '; state = 'double'; continue; }
    if (char === '`') { result += ' '; state = 'template'; continue; }
    if (char === '/' && (!previousSignificant || regexPrefix.test(previousSignificant))) {
      result += ' '; state = 'regex'; regexClass = false; continue;
    }
    result += char;
    if (!/\s/.test(char)) previousSignificant = char;
  }
  return result;
}

function executableJavaScript(html: string): string {
  const sources: string[] = [];
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) sources.push(match[1]);
  for (const match of html.matchAll(/\son[a-z][\w:-]*\s*=\s*(["'])([\s\S]*?)\1/gi)) sources.push(match[2]);
  return stripJavaScriptNonCode(sources.join('\n'));
}

function cortexBridgeAliases(html: string): string[] {
  const aliases = new Set(['cortexApp']);
  for (const match of html.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:window\s*\.\s*)?cortexApp\b/gi)) {
    aliases.add(match[1]);
  }
  return [...aliases];
}

function callsBridgeMember(html: string, aliases: readonly string[], member: string): boolean {
  const owner = `(?:${aliases.map(escapeRegex).join('|')})`;
  const optionalMember = member.replaceAll('\\s*\\.\\s*', '\\s*(?:\\?\\s*)?\\.\\s*');
  return new RegExp(`(?:window\\s*\\.\\s*)?${owner}\\s*(?:\\?\\s*)?\\.\\s*${optionalMember}`, 'i').test(html);
}

export function inspectInstalledAppLlmIntegration(html: string, projectScripts: readonly string[] = []): InstalledAppLlmIntegration {
  const projectExecutable = projectScripts.map((source) => stripJavaScriptNonCode(source)).join('\n');
  const executable = `${executableJavaScript(html)}\n${projectExecutable}`;
  const aliases = cortexBridgeAliases(executable);
  const usesCortexBridge = callsBridgeMember(executable, aliases, 'llm\\s*\\.\\s*invoke\\s*\\(');
  const inspectedSource = `${html}\n${projectScripts.join('\n')}`;
  const requestsDirectCredentials = /(?:api[\s_-]*key|anthropic[\s_-]*key|openai[\s_-]*key|x-api-key|authorization\s*[:=]\s*[`'"]?bearer|type\s*=\s*["']password["'][^>]*(?:api|key))/i.test(inspectedSource);
  const callsDirectModelEndpoint = /(?:api\.openai\.com|api\.anthropic\.com|localhost:11434|127\.0\.0\.1:11434|\/v1\/(?:chat\/completions|messages)|ollama)/i.test(inspectedSource);
  const usesCortexNotifications = callsBridgeMember(executable, aliases, 'notifications\\s*\\.\\s*show\\s*\\(')
    && callsBridgeMember(executable, aliases, 'permissions\\s*\\.\\s*request\\s*\\(\\s*2\\s*\\)');
  const usesBrowserNotifications = /Notification\s*\.\s*requestPermission\s*\(|new\s+Notification\s*\(/i.test(executable);
  const directLlmBlocked = !usesCortexBridge && (requestsDirectCredentials || callsDirectModelEndpoint);
  const manualCredentialFallback = usesCortexBridge && (requestsDirectCredentials || callsDirectModelEndpoint);
  const notificationBlocked = usesBrowserNotifications && !usesCortexNotifications;
  return {
    usesCortexBridge,
    requestsDirectCredentials,
    callsDirectModelEndpoint,
    manualCredentialFallback,
    usesCortexNotifications,
    usesBrowserNotifications,
    directLlmBlocked,
    notificationBlocked,
    blocked: directLlmBlocked || notificationBlocked,
  };
}
