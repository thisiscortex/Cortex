export type InstallableLocalRuntimeId = 'ollama' | 'lmstudio' | 'llamacpp';

export type InstallableLocalModel = {
  id: string;
  label: string;
  detail: string;
  aliases?: readonly string[];
};

/**
 * One catalog shared by the renderer, Local LLM APIs, and Cortex MCP. The
 * identifiers are runtime-specific: a friendly request must never be turned
 * into a made-up runtime command by an agent.
 */
export const LOCAL_INSTALLABLE_MODELS: Record<InstallableLocalRuntimeId, readonly InstallableLocalModel[]> = {
  ollama: [
    { id: 'qwen2.5-coder:0.5b', label: 'Qwen Coder 0.5B', detail: 'tiny coding' },
    { id: 'qwen2.5-coder:1.5b', label: 'Qwen Coder 1.5B', detail: 'small coding' },
    { id: 'qwen2.5-coder:3b', label: 'Qwen Coder 3B', detail: 'balanced coding' },
    { id: 'qwen2.5-coder:7b', label: 'Qwen Coder 7B', detail: 'better coding' },
    { id: 'qwen2.5-coder:14b', label: 'Qwen Coder 14B', detail: 'large coding' },
    { id: 'qwen2.5:0.5b', label: 'Qwen 2.5 0.5B', detail: 'tiny chat' },
    { id: 'qwen2.5:1.5b', label: 'Qwen 2.5 1.5B', detail: 'small chat' },
    { id: 'qwen2.5:3b', label: 'Qwen 2.5 3B', detail: 'balanced chat' },
    { id: 'qwen2.5:7b', label: 'Qwen 2.5 7B', detail: 'better chat' },
    { id: 'llama3.2:1b', label: 'Llama 3.2 1B', detail: 'tiny chat' },
    { id: 'llama3.2:3b', label: 'Llama 3.2 3B', detail: 'small chat' },
    { id: 'llama3.1:8b', label: 'Llama 3.1 8B', detail: 'general tools' },
    { id: 'gemma3:270m', label: 'Gemma 3 270M', detail: 'micro general' },
    { id: 'gemma3:1b', label: 'Gemma 3 1B', detail: 'tiny general' },
    { id: 'gemma3:4b', label: 'Gemma 3 4B', detail: 'small general' },
    { id: 'gemma3:12b', label: 'Gemma 3 12B', detail: 'large general' },
    { id: 'gemma3n:e2b', label: 'Gemma 3n E2B', detail: 'efficient laptop' },
    { id: 'gemma3n:e4b', label: 'Gemma 3n E4B', detail: 'better laptop' },
    { id: 'qwen3.5:2b', label: 'Qwen 3.5 2B', detail: 'new small' },
    { id: 'qwen3.5:4b', label: 'Qwen 3.5 4B', detail: 'new balanced' },
    {
      id: 'hf.co/lmstudio-community/Qwen3.8-27B-GGUF:Q4_K_M',
      label: 'Qwen 3.8 27B Q4 (Hugging Face)',
      detail: 'Hugging Face GGUF via Ollama; check available memory before downloading',
      aliases: [
        'qwen3.8-27b',
        'qwen3.8 27b',
        'qwen 3.8 27b',
        'qwen/qwen3.8-27b',
        'Qwen/Qwen3.8-27B',
        'https://huggingface.co/Qwen/Qwen3.8-27B',
      ],
    },
    { id: 'deepseek-r1:1.5b', label: 'DeepSeek R1 1.5B', detail: 'tiny reasoning' },
    { id: 'deepseek-r1:7b', label: 'DeepSeek R1 7B', detail: 'reasoning' },
    { id: 'deepseek-r1:8b', label: 'DeepSeek R1 8B', detail: 'better reasoning' },
    { id: 'phi4-mini', label: 'Phi 4 Mini', detail: 'small tools' },
    { id: 'mistral:7b', label: 'Mistral 7B', detail: 'general chat' },
    { id: 'granite3.3:2b', label: 'Granite 3.3 2B', detail: 'small enterprise' },
    { id: 'granite3.3:8b', label: 'Granite 3.3 8B', detail: 'enterprise tools' },
  ],
  lmstudio: [
    { id: 'qwen/qwen3.5-2b', label: 'Qwen 3.5 2B', detail: 'tiny chat' },
    { id: 'qwen/qwen3.5-4b', label: 'Qwen 3.5 4B', detail: 'small chat' },
    { id: 'qwen/qwen3.5-9b', label: 'Qwen 3.5 9B', detail: 'better chat' },
    {
      id: 'qwen/qwen3.5-27b',
      label: 'Qwen 3.5 27B',
      detail: 'large chat; check available memory before downloading',
      aliases: ['qwen3.5-27b', 'qwen3.5 27b', 'qwen 3.5 27b', 'qwen-3.5-27b'],
    },
    {
      id: 'qwen/qwen3.8-27b',
      label: 'Qwen 3.8 27B (Hugging Face)',
      detail: 'LM Studio Hub model backed by Hugging Face GGUF/MLX; check available memory before downloading',
      aliases: [
        'qwen3.8-27b',
        'qwen3.8 27b',
        'qwen 3.8 27b',
        'Qwen/Qwen3.8-27B',
        'https://huggingface.co/Qwen/Qwen3.8-27B',
      ],
    },
    { id: 'qwen/qwen3-4b-2507', label: 'Qwen 3 4B', detail: 'small tools' },
    { id: 'qwen/qwen3-4b-thinking-2507', label: 'Qwen 3 4B Thinking', detail: 'small reasoning' },
    { id: 'qwen/qwen3-coder-30b', label: 'Qwen 3 Coder 30B', detail: 'large coding' },
    { id: 'google/gemma-3-270m', label: 'Gemma 3 270M', detail: 'micro general' },
    { id: 'google/gemma-3-1b', label: 'Gemma 3 1B', detail: 'tiny general' },
    { id: 'google/gemma-3-4b', label: 'Gemma 3 4B', detail: 'small general' },
    { id: 'mistralai/ministral-3-3b', label: 'Ministral 3 3B', detail: 'small agentic' },
    { id: 'mistralai/ministral-3-3b-reasoning', label: 'Ministral 3 3B Reasoning', detail: 'small reasoning' },
    { id: 'mistralai/ministral-3-8b', label: 'Ministral 3 8B', detail: 'better agentic' },
    { id: 'mistralai/mistral-7b-instruct-v0.3', label: 'Mistral 7B Instruct', detail: 'general chat' },
    { id: 'deepseek/deepseek-r1-0528-qwen3-8b', label: 'DeepSeek R1 8B', detail: 'reasoning' },
    { id: 'deepseek/deepseek-r1-distill-qwen-7b', label: 'DeepSeek R1 Qwen 7B', detail: 'reasoning' },
    { id: 'microsoft/phi-4-mini', label: 'Phi 4 Mini', detail: 'small reasoning' },
    { id: 'microsoft/phi-4', label: 'Phi 4', detail: 'large reasoning' },
    { id: 'ibm/granite-4-h-micro', label: 'Granite 4 H Micro', detail: 'small tools' },
    { id: 'ibm/granite-4-micro', label: 'Granite 4 Micro', detail: 'small enterprise' },
  ],
  llamacpp: [
    { id: 'lmstudio-community/Qwen3.5-2B-GGUF:Q4_K_M', label: 'Qwen 3.5 2B Q4', detail: 'default GGUF' },
    { id: 'lmstudio-community/Qwen3.5-4B-GGUF:Q4_K_M', label: 'Qwen 3.5 4B Q4', detail: 'better GGUF' },
    { id: 'lmstudio-community/Qwen3.5-9B-GGUF:Q4_K_M', label: 'Qwen 3.5 9B Q4', detail: 'larger GGUF' },
    {
      id: 'https://huggingface.co/lmstudio-community/Qwen3.8-27B-GGUF/resolve/main/Qwen3.8-27B-Q4_K_M.gguf',
      label: 'Qwen 3.8 27B Q4 (Hugging Face)',
      detail: 'direct Hugging Face GGUF; check available memory before downloading',
      aliases: [
        'qwen3.8-27b',
        'qwen3.8 27b',
        'qwen 3.8 27b',
        'Qwen/Qwen3.8-27B',
        'https://huggingface.co/Qwen/Qwen3.8-27B',
      ],
    },
    { id: 'lmstudio-community/Qwen3-4B-Instruct-2507-GGUF:Q4_K_M', label: 'Qwen 3 4B Q4', detail: 'small GGUF' },
    { id: 'lmstudio-community/gemma-3-4b-it-GGUF:Q4_K_M', label: 'Gemma 3 4B Q4', detail: 'small GGUF' },
    { id: 'lmstudio-community/DeepSeek-R1-Distill-Qwen-7B-GGUF:Q4_K_M', label: 'DeepSeek R1 7B Q4', detail: 'reasoning GGUF' },
    { id: 'lmstudio-community/gemma-4-E4B-it-GGUF:Q4_K_M', label: 'Gemma 4 E4B Q4', detail: 'new GGUF' },
  ],
};

export function normalizeModelAlias(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[“”'`]/g, '')
    .replace(/[._:/@+-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findCatalogModels(value: string): Array<{
  runtimeId: InstallableLocalRuntimeId;
  model: InstallableLocalModel;
}> {
  const query = normalizeModelAlias(value);
  if (!query) return [];
  return (Object.entries(LOCAL_INSTALLABLE_MODELS) as Array<[InstallableLocalRuntimeId, readonly InstallableLocalModel[]]>).flatMap(
    ([runtimeId, models]) => models
      .filter((model) => [model.id, model.label, ...(model.aliases || [])]
        .some((candidate) => normalizeModelAlias(candidate) === query))
      .map((model) => ({ runtimeId, model })),
  );
}
