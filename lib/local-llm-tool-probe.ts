import { localChatCompletionsUrl, localRequestHeaders } from './local-llm';

export interface LocalLlmToolProbeResult {
  supportsTools: boolean;
  error?: string;
}
export async function probeLocalLlmTools(input: {
  baseUrl: string;
  apiKey?: string;
  model: string;
  timeoutMs?: number;
}): Promise<LocalLlmToolProbeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 15_000);
  try {
    const response = await fetch(localChatCompletionsUrl(input.baseUrl), {
      method: 'POST',
      headers: localRequestHeaders(input.apiKey, true),
      body: JSON.stringify({
        model: input.model,
        stream: false,
        messages: [
          { role: 'user', content: 'Call the test_tool once with {"ok": true}. Do not answer in plain text.' },
        ],
        tools: [
          {
            type: 'function',
            function: {
              name: 'test_tool',
              description: 'Tool support probe.',
              parameters: {
                type: 'object',
                properties: { ok: { type: 'boolean' } },
                required: ['ok'],
              },
            },
          },
        ],
        tool_choice: 'auto',
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      return {
        supportsTools: false,
        error: `HTTP ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`,
      };
    }

    const data = await response.json().catch(() => null) as any;
    const toolCalls = data?.choices?.[0]?.message?.tool_calls;
    return {
      supportsTools: Array.isArray(toolCalls)
        && toolCalls.some((call: any) => call?.function?.name === 'test_tool'),
    };
  } catch (error: any) {
    return {
      supportsTools: false,
      error: error?.name === 'AbortError'
        ? 'Local tool probe timed out.'
        : error?.message || 'Local tool probe failed.',
    };
  } finally {
    clearTimeout(timer);
  }
}
