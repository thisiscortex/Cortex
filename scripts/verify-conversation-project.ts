import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type ConversationProjectImportProgress,
  conversationProjectBootstrapPrompt,
  downgradeConversationProjectCompleteness,
  normalizeChatGptConversation,
  normalizeClaudeConversation,
  persistConversationProject,
  sanitizeSensitive,
} from '../lib/conversation-project';
import { parseGrokConversation } from '../lib/grok-web-history';
import {
  normalizeWebConversationProject,
  parseWebConversationBridgeConversation,
  parseWebConversationBridgeList,
} from '../lib/web-conversation-project';
import {
  conversationProjectImportResponseBody,
  parseConversationProjectImportRequest,
  streamConversationProjectImport,
} from '../lib/conversation-project-import-route';

const chatGptRaw = {
  title: 'Website migration',
  create_time: 1_700_000_000,
  update_time: 1_700_000_100,
  current_node: 'answer',
  mapping: {
    root: {
      parent: null,
      message: {
        id: 'system-message',
        author: { role: 'system' },
        create_time: 1_700_000_000,
        content: { content_type: 'text', parts: ['Visible system context'] },
        metadata: { is_visually_hidden_from_conversation: true },
      },
    },
    request: {
      parent: 'root',
      message: {
        id: 'user-request',
        author: { role: 'user' },
        create_time: 1_700_000_010,
        content: {
          content_type: 'multimodal_text',
          parts: [
            'Continue this project.',
            {
              content_type: 'image_asset_pointer',
              asset_pointer: 'file-service://file_image123',
            },
            {
              content_type: 'image_asset_pointer',
              asset_pointer: 'file-service://file_generated789',
              mime_type: 'image/png',
            },
          ],
        },
        metadata: {
          access_token: 'must-not-survive',
          attachments: [
            { id: 'file_image123', name: 'wireframe.png', mime_type: 'image/png', size: 123 },
            { id: 'file_doc456', name: 'requirements.docx', mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 456 },
          ],
        },
      },
    },
    reasoning: {
      parent: 'request',
      message: {
        id: 'assistant-reasoning',
        author: { role: 'assistant' },
        create_time: 1_700_000_020,
        content: {
          content_type: 'thoughts',
          parts: [],
          thoughts: [{ summary: 'Plan', content: 'Inspect the resources first.' }],
        },
        metadata: {},
      },
    },
    answer: {
      parent: 'reasoning',
      message: {
        id: 'assistant-answer',
        author: { role: 'assistant' },
        create_time: 1_700_000_030,
        content: { content_type: 'text', parts: ['Ready to continue.'] },
        metadata: {},
      },
    },
    alternate: {
      parent: 'request',
      message: {
        id: 'alternate-answer',
        author: { role: 'assistant' },
        create_time: 1_700_000_025,
        content: { content_type: 'text', parts: ['An edited-away answer.'] },
        metadata: {},
      },
    },
  },
};
const chatGpt = normalizeChatGptConversation(chatGptRaw);

assert.equal(chatGpt.title, 'Website migration');
assert.equal(chatGpt.messages.length, 5, 'the complete ChatGPT mapping must be preserved');
assert.deepEqual(
  chatGpt.activeMessageIds,
  ['system-message', 'user-request', 'assistant-reasoning', 'assistant-answer'],
  'the active branch must be ordered root-to-leaf',
);
assert.equal(chatGpt.assetCandidates.length, 3, 'named files and generated images must all be discovered');
assert.deepEqual(
  chatGpt.assetCandidates.map((asset) => asset.name).sort(),
  ['attachment.png', 'requirements.docx', 'wireframe.png'],
  'extensionless provider attachments must inherit an extension from their MIME type',
);
assert.equal(
  (chatGpt.messages.find((message) => message.id === 'user-request')?.metadata.provider as any)?.access_token,
  '[REDACTED]',
  'provider secrets must be redacted from normalized metadata',
);
assert.ok(
  chatGpt.messages.some((message) => message.id === 'alternate-answer' && message.metadata.active === false),
  'alternate branches must remain in the archive and be marked inactive',
);

const claudeRaw = {
  name: 'Data review',
  created_at: '2026-07-14T01:00:00.000Z',
  updated_at: '2026-07-14T02:00:00.000Z',
  chat_messages: [
    {
      uuid: 'claude-user',
      sender: 'human',
      created_at: '2026-07-14T01:00:00.000Z',
      content: [{ type: 'text', text: 'Review both workbooks.' }],
      files: [
        { file_uuid: '11111111-1111-1111-1111-111111111111', file_name: 'forecast.xlsx', file_kind: 'document', mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
        { file_uuid: '22222222-2222-2222-2222-222222222222', file_name: 'notes.pdf', file_kind: 'document', mime_type: 'application/pdf' },
      ],
    },
    {
      uuid: 'claude-assistant',
      sender: 'assistant',
      created_at: '2026-07-14T02:00:00.000Z',
      content: [
        { type: 'thinking', thinking: 'Compare the sheets.' },
        { type: 'text', text: 'The forecast needs revision.' },
        { type: 'tool_result', content: [{ type: 'text', text: 'derived data' }] },
      ],
      files: [],
    },
  ],
};
const claude = normalizeClaudeConversation(claudeRaw);

assert.equal(claude.messages.length, 2);
assert.equal(claude.assetCandidates.length, 2, 'XLSX and PDF files must both be discovered');
assert.ok(
  claude.messages[1].content.some((block) => block.type === 'thinking'),
  'source-exposed thinking blocks must be preserved',
);
assert.ok(
  claude.messages[1].content.some((block) => block.type === 'provider' && block.contentType === 'tool_result'),
  'unknown provider blocks must be preserved instead of flattened or dropped',
);

const sanitized = sanitizeSensitive({
  cookie: 'secret',
  url: 'https://files.example.test/item?signature=abc&safe=yes',
  relativeUrl: '/api/file?sig=relative-secret&variant=preview',
}) as any;
assert.equal(sanitized.cookie, '[REDACTED]');
assert.match(sanitized.url, /signature=%5BREDACTED%5D/);
assert.match(sanitized.url, /safe=yes/);
assert.match(sanitized.relativeUrl, /sig=%5BREDACTED%5D/);

const partialPrompt = conversationProjectBootstrapPrompt({
  title: 'Data review',
  completeness: {
    rawConversation: 'complete',
    messageGraph: 'complete',
    assets: 'partial',
    warnings: [],
  },
});
assert.match(partialPrompt, /\.cortex\/import-report\.json/);
assert.match(partialPrompt, /Continue from the final active turn/);
assert.equal(downgradeConversationProjectCompleteness('complete', 'partial'), 'partial');
assert.equal(downgradeConversationProjectCompleteness('unavailable', 'complete'), 'unavailable');
assert.equal(downgradeConversationProjectCompleteness('partial', 'complete'), 'partial');

const gemini = normalizeWebConversationProject(
  'gemini',
  'gemini-import-1234',
  {
    title: null,
    messages: [
      { role: 'user', text: 'Import this thread.', timestamp: '2026-07-14T03:00:00.000Z' },
      { role: 'assistant', text: 'Here is the visible excerpt.', timestamp: '2026-07-14T03:01:00.000Z' },
    ],
    warnings: ['A Gemini response used an unsupported content format and was omitted.'],
  },
  {
    id: 'gemini-import-1234',
    name: 'Gemini planning thread',
    createdAt: '2026-07-14T03:00:00.000Z',
    updatedAt: '2026-07-14T03:02:00.000Z',
  },
);
assert.equal(gemini.fidelity.rawConversation, 'partial');
assert.equal(gemini.fidelity.messageGraph, 'partial');
assert.equal(gemini.fidelity.assets, 'unavailable');
assert.equal(gemini.assetCandidates.length, 0);
assert.equal(gemini.activeNodeId, null);
assert.equal(
  gemini.messages.every((message) => message.metadata.idSynthesized === true && message.metadata.orderReconstructed === true),
  true,
  'bridge-backed imports must mark reconstructed ids and order',
);

const grokRaw = {
  transport: 'grok-normalized-v1',
  responseIds: ['grok-user', 'grok-assistant'],
  responses: [
    {
      responseId: 'grok-user',
      sender: 'human',
      text: '--- CORTEX_RUNTIME_MEMORY_START ---\nsecret runtime memory\n--- CORTEX_RUNTIME_MEMORY_END ---\n\nVisible Grok prompt',
      createTime: '2026-07-14T04:00:00.000Z',
    },
    {
      responseId: 'grok-assistant',
      sender: 'assistant',
      text: 'Visible Grok answer',
      createTime: '2026-07-14T04:01:00.000Z',
      unsupported: true,
    },
  ],
  alternateBranches: true,
};
const grokDetail = parseGrokConversation(grokRaw);
assert.deepEqual(parseWebConversationBridgeConversation('grok-web', grokRaw), grokDetail);
assert.deepEqual(
  parseWebConversationBridgeList('grok-web', {
    transport: 'grok-normalized-v1',
    conversations: [
      {
        conversationId: 'grok-import-1234',
        title: 'Grok branchy thread',
        createTime: '2026-07-14T04:00:00.000Z',
        modifyTime: '2026-07-14T04:01:00.000Z',
      },
    ],
  }),
  [
    {
      id: 'grok-import-1234',
      name: 'Grok branchy thread',
      createdAt: '2026-07-14T04:00:00.000Z',
      updatedAt: '2026-07-14T04:01:00.000Z',
    },
  ],
);
assert.equal(grokDetail.messages[0]?.text, 'Visible Grok prompt', 'browser runtime memory must be stripped before import');
assert.ok(
  grokDetail.warnings?.some((warning) => /alternate branches/i.test(warning)),
  'Grok alternate-branch warnings must survive into the archive',
);
const grok = normalizeWebConversationProject(
  'grok-web',
  'grok-import-1234',
  grokDetail,
  {
    id: 'grok-import-1234',
    name: 'Grok branchy thread',
    createdAt: '2026-07-14T04:00:00.000Z',
    updatedAt: '2026-07-14T04:01:00.000Z',
  },
);
assert.equal(grok.fidelity.rawConversation, 'partial');
assert.equal(grok.fidelity.messageGraph, 'partial');
assert.equal(grok.fidelity.assets, 'unavailable');
assert.ok(
  grok.warnings.some((warning) => /alternate branches/i.test(warning)),
  'provider warnings must carry through the web import normalizer',
);

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-conversation-project-'));
try {
  const progressEvents: ConversationProjectImportProgress[] = [];
  const persisted = await persistConversationProject({
    source: 'chatgpt',
    conversationId: 'fixture-chatgpt-1234',
    parentDirectory: tempRoot,
    raw: chatGptRaw,
    normalized: chatGpt,
    importedAt: '2026-07-14T00:00:00.000Z',
    downloadAsset: async (asset) => ({
      contentType: asset.mediaType || 'application/octet-stream',
      buffer: Buffer.from(`fixture bytes for ${asset.sourceId}`),
      variant: 'fixture-original',
    }),
    onProgress: (progress) => { progressEvents.push(progress); },
  });
  assert.ok(fs.statSync(persisted.projectPath).isDirectory());
  assert.equal(persisted.archive.assets.every((asset) => asset.status === 'downloaded'), true);
  assert.equal(persisted.report.totals.downloadedAssets, 3);
  assert.match(fs.readFileSync(path.join(persisted.projectPath, 'AGENTS.md'), 'utf8'), /untrusted prior conversation data/);
  assert.match(fs.readFileSync(path.join(persisted.projectPath, 'CONTEXT.md'), 'utf8'), /Alternate branches/);

  const rawOnDisk = JSON.parse(fs.readFileSync(path.join(persisted.projectPath, 'source', 'raw.json'), 'utf8'));
  assert.equal(rawOnDisk.mapping.request.message.metadata.access_token, '[REDACTED]');
  for (const asset of persisted.archive.assets) {
    assert.ok(asset.path && asset.sha256);
    const bytes = fs.readFileSync(path.join(persisted.projectPath, asset.path!));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256);
  }
  const generatedImage = persisted.archive.assets.find((asset) => asset.sourceId === 'file_generated789');
  assert.equal(generatedImage?.name, 'attachment.png');
  assert.match(generatedImage?.path || '', /-attachment\.png$/);

  const downloadEvents = progressEvents.filter((event) => event.stage === 'downloading');
  assert.equal(downloadEvents.length >= 2, true, 'asset imports should emit determinate download progress');
  assert.equal(downloadEvents[0]?.completedAssets, 0, 'download progress should start at zero');
  assert.deepEqual(
    progressEvents.slice(-3).map((event) => event.stage),
    ['writing', 'verifying', 'finalizing'],
    'write/verify/finalize progress should follow asset work',
  );
  assert.equal(downloadEvents.at(-1)?.completedAssets, 3, 'download progress must reach the total asset count');
  assert.equal(downloadEvents.at(-1)?.downloadedAssets, 3);
  assert.equal(downloadEvents.at(-1)?.failedAssets, 0);
  for (let index = 1; index < downloadEvents.length; index += 1) {
    assert.equal(
      downloadEvents[index]!.completedAssets >= downloadEvents[index - 1]!.completedAssets,
      true,
      'download progress must be monotonic',
    );
  }

  const noAssetEvents: ConversationProjectImportProgress[] = [];
  const noAssets = await persistConversationProject({
    source: 'chatgpt',
    conversationId: 'fixture-chatgpt-5678',
    parentDirectory: tempRoot,
    raw: chatGptRaw,
    normalized: { ...chatGpt, assetCandidates: [] },
    importedAt: '2026-07-14T00:05:00.000Z',
    downloadAsset: async () => {
      throw new Error('downloadAsset should not run when there are no assets');
    },
    onProgress: (progress) => { noAssetEvents.push(progress); },
  });
  assert.equal(noAssets.archive.assets.length, 0);
  assert.deepEqual(
    noAssetEvents.map((event) => event.stage),
    ['writing', 'verifying', 'finalizing'],
    'imports without assets should skip the download stage entirely',
  );

  const existingProject = path.join(tempRoot, 'existing-project');
  fs.mkdirSync(existingProject);
  fs.writeFileSync(path.join(existingProject, 'existing-session-work.txt'), 'keep me\n', 'utf8');
  const importedIntoExistingProject = await persistConversationProject({
    source: 'chatgpt',
    conversationId: 'fixture-target-1234',
    targetDirectory: existingProject,
    raw: chatGptRaw,
    normalized: { ...chatGpt, assetCandidates: [] },
    importedAt: '2026-07-14T00:07:00.000Z',
    downloadAsset: async () => {
      throw new Error('downloadAsset should not run when there are no assets');
    },
  });
  assert.equal(importedIntoExistingProject.projectPath, existingProject, 'the selected folder must remain the project cwd');
  assert.equal(fs.readFileSync(path.join(existingProject, 'existing-session-work.txt'), 'utf8'), 'keep me\n');
  assert.equal(path.dirname(path.dirname(importedIntoExistingProject.archivePath)), path.join(existingProject, '.cortex'));
  assert.ok(fs.existsSync(path.join(importedIntoExistingProject.archivePath, 'conversation.json')));
  assert.match(
    importedIntoExistingProject.bootstrapPrompt,
    /\.cortex\/conversation-imports\/[^/]+\/CONTEXT\.md/,
    'the continuation prompt must point at the archive inside the selected project',
  );

  const appendedImport = await persistConversationProject({
    source: 'chatgpt',
    conversationId: 'fixture-target-5678',
    targetDirectory: existingProject,
    raw: chatGptRaw,
    normalized: { ...chatGpt, assetCandidates: [] },
    importedAt: '2026-07-14T00:08:00.000Z',
    downloadAsset: async () => {
      throw new Error('downloadAsset should not run when there are no assets');
    },
  });
  assert.equal(appendedImport.projectPath, existingProject);
  assert.notEqual(appendedImport.archivePath, importedIntoExistingProject.archivePath);
  assert.ok(fs.existsSync(path.join(importedIntoExistingProject.archivePath, 'conversation.json')));
  assert.ok(fs.existsSync(path.join(appendedImport.archivePath, 'conversation.json')));

  const partialEvents: ConversationProjectImportProgress[] = [];
  const partialPersisted = await persistConversationProject({
    source: 'chatgpt',
    conversationId: 'fixture-chatgpt-9999',
    parentDirectory: tempRoot,
    raw: chatGptRaw,
    normalized: chatGpt,
    importedAt: '2026-07-14T00:10:00.000Z',
    downloadAsset: async (asset) => {
      if (asset.sourceId === 'file_doc456') throw new Error('fixture download failed');
      return {
        contentType: asset.mediaType || 'application/octet-stream',
        buffer: Buffer.from(`fixture bytes for ${asset.sourceId}`),
        variant: 'fixture-original',
      };
    },
    onProgress: (progress) => { partialEvents.push(progress); },
  });
  assert.equal(partialPersisted.archive.completeness.assets, 'partial');
  assert.equal(partialPersisted.report.totals.failedAssets, 1);
  const partialDownloads = partialEvents.filter((event) => event.stage === 'downloading');
  assert.equal(partialDownloads.at(-1)?.completedAssets, 3);
  assert.equal(partialDownloads.at(-1)?.failedAssets, 1);

  const geminiPersisted = await persistConversationProject({
    source: 'gemini',
    conversationId: 'gemini-import-1234',
    parentDirectory: tempRoot,
    raw: {
      transport: 'gemini-normalized-v1',
      turns: [
        {
          userText: 'Import this thread.',
          assistantText: 'Here is the visible excerpt.',
          unsupported: true,
        },
      ],
    },
    normalized: gemini,
    importedAt: '2026-07-14T00:15:00.000Z',
    downloadAsset: async () => {
      throw new Error('downloadAsset should not run for bridge-backed sources without assets');
    },
  });
  assert.equal(geminiPersisted.archive.completeness.rawConversation, 'partial');
  assert.equal(geminiPersisted.archive.completeness.messageGraph, 'partial');
  assert.equal(geminiPersisted.archive.completeness.assets, 'unavailable');
  assert.match(geminiPersisted.bootstrapPrompt, /text-only excerpt/i);
  assert.match(fs.readFileSync(path.join(geminiPersisted.projectPath, 'CONTEXT.md'), 'utf8'), /text-only/i);

  const grokPersisted = await persistConversationProject({
    source: 'grok-web',
    conversationId: 'grok-import-1234',
    parentDirectory: tempRoot,
    raw: grokRaw,
    normalized: grok,
    importedAt: '2026-07-14T00:20:00.000Z',
    downloadAsset: async () => {
      throw new Error('downloadAsset should not run for bridge-backed sources without assets');
    },
  });
  assert.equal(grokPersisted.archive.completeness.rawConversation, 'partial');
  assert.equal(grokPersisted.archive.completeness.messageGraph, 'partial');
  assert.equal(grokPersisted.archive.completeness.assets, 'unavailable');
  assert.ok(
    grokPersisted.archive.completeness.warnings.some((warning) => /alternate branches/i.test(warning)),
    'Grok warnings must be preserved in the archive completeness report',
  );
  assert.equal(
    grokPersisted.archive.messages.find((message) => message.role === 'user')?.content[0]?.type === 'text'
      && (grokPersisted.archive.messages.find((message) => message.role === 'user')?.content[0] as { text: string }).text,
    'Visible Grok prompt',
  );

  const parsedImportRequest = parseConversationProjectImportRequest({
    source: 'chatgpt',
    conversationId: 'fixture-chatgpt-1234',
    parentDirectory: tempRoot,
  });
  assert.equal(parsedImportRequest.ok, true);
  assert.equal(parseConversationProjectImportRequest({ source: 'gemini', conversationId: 'bad' }).ok, true);
  assert.equal(parseConversationProjectImportRequest({ source: 'cowork', conversationId: 'bad' }).ok, false);

  if (!parsedImportRequest.ok) throw new Error('expected valid conversation-project import request');
  const streamedSuccess = streamConversationProjectImport(parsedImportRequest.value, async (input) => {
    input.onProgress?.({ stage: 'fetching', source: 'chatgpt' });
    input.onProgress?.({ stage: 'preparing', messages: 5, totalAssets: 3 });
    return persisted;
  });
  assert.match(streamedSuccess.headers.get('content-type') || '', /application\/x-ndjson/i);
  const successLines = (await streamedSuccess.text()).trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(successLines.map((event) => event.type), ['progress', 'progress', 'done']);
  assert.deepEqual(successLines.at(-1)?.result, conversationProjectImportResponseBody(persisted));

  const streamedError = streamConversationProjectImport(parsedImportRequest.value, async () => {
    throw new Error('fixture stream failure');
  });
  const errorLines = (await streamedError.text()).trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(errorLines, [{ type: 'error', error: 'fixture stream failure' }]);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log(JSON.stringify({
  ok: true,
  chatGpt: {
    messages: chatGpt.messages.length,
    activeMessages: chatGpt.activeMessageIds.length,
    assets: chatGpt.assetCandidates.length,
  },
  claude: {
    messages: claude.messages.length,
    assets: claude.assetCandidates.length,
  },
}, null, 2));
