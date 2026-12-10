export const popupSettings = {
  permissionMode: 'default', ponytailMode: 'off', computerControl: false, obsidian: false,
  capforge: false, cortexBuilder: false, chromeDevToolsTarget: 'isolated',
};

export function popupControlFixture(url: URL): Response | null {
  if (url.searchParams.get('metadata') === '1') return Response.json({ cwd: '/fixture', settings: popupSettings });
  if (url.pathname === '/api/agent-models') return Response.json({ selectedModel: 'fixture-model', selectedReasoning: 'medium', models: [
    { value: 'fixture-model', label: 'Fixture Model', contextWindow: 100000, reasoningLevels: ['low', 'medium', 'high'], defaultReasoning: 'medium', fastMode: { description: 'Fixture Fast capability', serviceTier: 'fixture-priority' } },
  ] });
  if (url.pathname === '/api/settings') return Response.json({
    installedProducts: { 'chrome-devtools-mcp': true },
    agentFastModeByProvider: { claude: false, codex: false },
  });
  if (url.pathname === '/api/status') return Response.json({
    settings: { installedProducts: { 'chrome-devtools-mcp': true },
      agentFastModeByProvider: { claude: false, codex: false } },
    installedVersions: {}, capforgeAvailable: false,
  });
  if (url.pathname === '/api/skills') return Response.json({ skills: [] });
  if (url.pathname === '/api/action-macro') return Response.json({ recording: false, recordings: [] });
  if (url.pathname === '/api/response-styles/settings') return Response.json({ settings: { enabled: false }, styles: [], providers: [] });
  if (url.pathname.endsWith('/response-style')) return Response.json({ override: 'inherit', effectiveStyle: null, providerStatus: { supported: true } });
  return null;
}
