import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { findCatalogModels, LOCAL_INSTALLABLE_MODELS } from '../lib/local-llm-model-catalog';
import { normalizeLlamaCppModelName, normalizeLmStudioModelName, normalizeOllamaModelName } from '../lib/local-llm-runtime';
import { probeLocalLlmTools } from '../lib/local-llm-tool-probe';

const qwen27 = findCatalogModels('Qwen3.5-27B');
assert.deepEqual(qwen27.map((match) => [match.runtimeId, match.model.id]), [
  ['lmstudio', 'qwen/qwen3.5-27b'],
]);
const qwen38 = findCatalogModels('https://huggingface.co/Qwen/Qwen3.8-27B');
assert.deepEqual(qwen38.map((match) => [match.runtimeId, match.model.id]), [
  ['ollama', 'hf.co/lmstudio-community/Qwen3.8-27B-GGUF:Q4_K_M'],
  ['lmstudio', 'qwen/qwen3.8-27b'],
  ['llamacpp', 'https://huggingface.co/lmstudio-community/Qwen3.8-27B-GGUF/resolve/main/Qwen3.8-27B-Q4_K_M.gguf'],
]);
assert.equal(LOCAL_INSTALLABLE_MODELS.lmstudio.some((model) => model.id === 'qwen/qwen3.5-27b'), true);
assert.equal(LOCAL_INSTALLABLE_MODELS.lmstudio.some((model) => model.id === 'qwen/qwen3.8-27b'), true);
assert.equal(normalizeOllamaModelName('qwen2.5-coder:7b'), 'qwen2.5-coder:7b');
assert.equal(normalizeOllamaModelName('hf.co/lmstudio-community/Qwen3.8-27B-GGUF:Q4_K_M'), 'hf.co/lmstudio-community/Qwen3.8-27B-GGUF:Q4_K_M');
assert.equal(normalizeLmStudioModelName('qwen/qwen3.5-27b'), 'qwen/qwen3.5-27b');
assert.equal(normalizeLmStudioModelName('qwen/qwen3.8-27b'), 'qwen/qwen3.8-27b');
assert.equal(normalizeLlamaCppModelName('lmstudio-community/Qwen3.5-9B-GGUF:Q4_K_M'), 'lmstudio-community/Qwen3.5-9B-GGUF:Q4_K_M');
assert.equal(normalizeLlamaCppModelName('https://huggingface.co/lmstudio-community/Qwen3.8-27B-GGUF/resolve/main/Qwen3.8-27B-Q4_K_M.gguf'), 'https://huggingface.co/lmstudio-community/Qwen3.8-27B-GGUF/resolve/main/Qwen3.8-27B-Q4_K_M.gguf');
assert.equal(normalizeLlamaCppModelName('http://example.com/model.gguf'), null);

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    choices: [{ message: { tool_calls: [{ function: { name: 'test_tool' } }] } }],
  }));
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

try {
  const address = server.address() as AddressInfo;
  const probe = await probeLocalLlmTools({
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    model: 'qwen/qwen3.5-27b',
    timeoutMs: 2_000,
  });
  assert.equal(probe.supportsTools, true);
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

for (const [file, anchors] of Object.entries({
  'app/api/local-llm/agent/route.ts': ['X-Cortex-Capability', 'action === \'plan\'', 'action === \'confirm\'', 'action === \'status\''],
  'lib/local-llm-install.ts': ['requiresConfirmation: true', 'state.plans', 'state.jobs', 'probeLocalLlmTools'],
  'cortex-skills/local-llm/SKILL.md': ['local_llm_plan_install', 'local_llm_confirm_install', 'activate'],
})) {
  const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
  for (const anchor of anchors) assert.ok(source.includes(anchor), `${file} is missing Local LLM agent anchor: ${anchor}`);
}

console.log('local LLM agent verification passed');
