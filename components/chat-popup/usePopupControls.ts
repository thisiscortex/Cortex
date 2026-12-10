'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { ChatPopupTarget } from '@/lib/chat-popup';
import type { SessionSettings } from '@/lib/session-settings';
import type { EngineKind, ReasoningLevel } from '@/lib/engines/types';
import type { SkillEntry } from '@/components/chat/types';
import type { LocalLlmStatus, LocalRuntimeDiscovery } from '@/components/local-llm/types';
import {
  normalizeAgentModel,
  normalizeReasoning,
  sanitizeProviderFastModeCapability,
  FALLBACK_AGENT_MODEL_OPTIONS,
  type AgentModelOption,
} from '@/lib/agent-config';

async function readJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error || 'Could not load chat controls.');
  return data;
}

export function usePopupControls(target: ChatPopupTarget) {
  const t = useTranslations('sessionWorkspace');
  const url = `/api/session/${encodeURIComponent(target.slug)}/${encodeURIComponent(target.sessionId)}?provider=${target.provider}`;
  const [metadata, setMetadata] = useState<{ cwd: string | null; settings: SessionSettings } | null>(null);
  const [catalog, setCatalog] = useState<{ models: AgentModelOption[]; model: string; reasoning: ReasoningLevel } | null>(null);
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [installed, setInstalled] = useState<Record<string, boolean>>({});
  const [capforgeAvailable, setCapforgeAvailable] = useState<boolean | null>(null);
  const [fastModeByProvider, setFastModeByProvider] = useState<Partial<Record<EngineKind, boolean>>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [localStatus, setLocalStatus] = useState<LocalLlmStatus | null>(null);
  const version = useRef(0);
  const savingRef = useRef(false);
  const headers = { 'Content-Type': 'application/json', ...(target.provider === 'meta' ? { 'x-cortex-meta-model-api': '1' } : {}) };
  const refreshSettings = useCallback(async () => {
    const request = version.current;
    try {
      const data = await readJson(url + '&metadata=1');
      if (request === version.current && !savingRef.current) setMetadata(data);
    } catch (reason) { setError(String(reason)); }
  }, [url]);
  const refreshSkills = useCallback(async () => {
    try { const data = await readJson(`/api/skills?provider=${target.provider}`); setSkills(data.skills ?? []); }
    catch (reason) { setError(String(reason)); }
  }, [target.provider]);
  useEffect(() => {
    let closed = false;
    const refresh = async () => {
      if (savingRef.current) return;
      const request = ++version.current;
      const results = await Promise.allSettled([
        readJson(url + '&metadata=1'),
        readJson(`/api/agent-models?provider=${target.provider}`, { headers: target.provider === 'meta' ? { 'x-cortex-meta-model-api': '1' } : {} }),
        readJson('/api/status'),
        target.provider === 'local' ? readJson('/api/local-llm/status') : Promise.resolve(null),
      ]);
      if (closed || request !== version.current || savingRef.current) return;
      const [meta, models, global, local] = results;
      if (meta.status === 'fulfilled') setMetadata(meta.value);
      if (models.status === 'fulfilled') {
        const rawOptions = (Array.isArray(models.value.models) ? models.value.models : FALLBACK_AGENT_MODEL_OPTIONS[target.provider]) as AgentModelOption[];
        const options = rawOptions.map((option) => {
          const { fastMode: _untrustedFastMode, ...rest } = option;
          const fastMode = sanitizeProviderFastModeCapability(target.provider, _untrustedFastMode);
          return fastMode ? { ...rest, fastMode } : rest;
        });
        const model = normalizeAgentModel(target.provider, models.value.selectedModel, options);
        setCatalog({ models: options, model, reasoning: normalizeReasoning(target.provider, model, models.value.selectedReasoning, options) });
      }
      if (global.status === 'fulfilled') {
        const globalSettings = global.value.settings ?? {};
        setInstalled(globalSettings.installedProducts ?? {});
        setCapforgeAvailable(global.value.capforgeAvailable === true);
        setFastModeByProvider((current) => ({
          ...current,
          [target.provider]: globalSettings.agentFastModeByProvider?.[target.provider] === true,
        }));
      }
      if (local.status === 'fulfilled') setLocalStatus(local.value);
      const failed = results.find(result => result.status === 'rejected');
      setError(failed?.status === 'rejected' ? String(failed.reason) : null);
    };
    void refresh(); void refreshSkills();
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    return () => { closed = true; window.removeEventListener('focus', onFocus); };
  }, [url, target.provider, refreshSkills]);

  const updateSettings = async (settings: Partial<SessionSettings>, resetPermissions = false) => {
    if (savingRef.current) return;
    savingRef.current = true; version.current++; setSaving(true); setError(null);
    try {
      const data = await readJson(url, { method: 'PATCH', headers, body: JSON.stringify({ settings, resetPermissions }) });
      setMetadata(current => current ? { ...current, settings: data.settings } : current);
      return { restartRequired: data.realtimePermission?.restartRequired === true };
    } catch (reason) { setError(String(reason)); }
    finally { savingRef.current = false; setSaving(false); }
  };
  const updateModel = async (model: string, reasoning?: ReasoningLevel) => {
    if (!catalog || savingRef.current) return;
    const nextReasoning = normalizeReasoning(target.provider, model, reasoning ?? catalog.reasoning, catalog.models);
    savingRef.current = true; version.current++; setSaving(true); setError(null);
    try {
      const data = await readJson('/api/settings', { method: 'PATCH', headers, body: JSON.stringify({
        agentModelByProvider: { [target.provider]: model }, agentReasoningByProvider: { [target.provider]: nextReasoning },
      }) });
      const confirmedModel = normalizeAgentModel(target.provider, data.agentModelByProvider[target.provider], catalog.models);
      setCatalog({ ...catalog, model: confirmedModel, reasoning: normalizeReasoning(target.provider, confirmedModel, data.agentReasoningByProvider[target.provider], catalog.models) });
    } catch (reason) { setError(String(reason)); }
    finally { savingRef.current = false; setSaving(false); }
  };
  const updateFastMode = async (enabled: boolean) => {
    if (savingRef.current) return;
    const previous = fastModeByProvider[target.provider] === true;
    savingRef.current = true; version.current++; setSaving(true); setError(null);
    setFastModeByProvider(current => ({ ...current, [target.provider]: enabled }));
    try {
      const data = await readJson('/api/settings', { method: 'PATCH', headers, body: JSON.stringify({
        agentFastModeByProvider: { [target.provider]: enabled },
      }) });
      setFastModeByProvider(current => ({
        ...current,
        [target.provider]: data.agentFastModeByProvider?.[target.provider] === true,
      }));
    } catch {
      setFastModeByProvider(current => ({ ...current, [target.provider]: previous }));
      setError(t('fastModeSaveError'));
    } finally { savingRef.current = false; setSaving(false); }
  };
  const useLocalRuntime = async (runtime: LocalRuntimeDiscovery) => {
    if (!runtime.baseUrl || savingRef.current) return;
    savingRef.current = true; version.current++; setSaving(true); setError(null);
    try {
      await readJson('/api/local-llm/config', { method: 'POST', headers, body: JSON.stringify({
        baseUrl: runtime.baseUrl, runtimeId: runtime.runtimeId, label: runtime.label,
        binaryPath: runtime.binaryPaths?.[0], appPath: runtime.appPaths?.[0], modelDir: runtime.modelPaths?.[0],
      }) });
      setLocalStatus(await readJson('/api/local-llm/status'));
      const next = await readJson('/api/agent-models?provider=local');
      setCatalog({ models: next.models, model: next.selectedModel, reasoning: next.selectedReasoning });
    } catch (reason) { setError(String(reason)); }
    finally { savingRef.current = false; setSaving(false); }
  };
  return {
    metadata,
    catalog,
    skills,
    installed,
    capforgeAvailable,
    error,
    saving,
    fastMode: fastModeByProvider[target.provider] === true,
    localStatus,
    useLocalRuntime,
    updateSettings,
    updateModel,
    updateFastMode,
    refreshSkills,
    refreshSettings,
  };
}
