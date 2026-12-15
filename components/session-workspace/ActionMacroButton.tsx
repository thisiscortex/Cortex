'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ActionMacroControls } from './ActionMacroControls';
import { ActionMacroRecordsModal } from './ActionMacroRecordsModal';
import type { ActionMacroPermissionPrompt, ActionMacroRecording, ActionMacroSummary } from './types';

export function ActionMacroButton({
  attachedName,
  onAttachRecording,
  onClearAttached,
  onEnableComputerControl,
}: {
  attachedName?: string | null;
  onAttachRecording?: (recording: ActionMacroRecording) => void;
  onClearAttached?: () => void;
  onEnableComputerControl?: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionWorkspace');
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [recordings, setRecordings] = useState<ActionMacroSummary[]>([]);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [selectedRecording, setSelectedRecording] = useState<ActionMacroRecording | null>(null);
  const [loadingRecording, setLoadingRecording] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [renameBusy, setRenameBusy] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const startedAtRef = useRef<number>(0);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showNotice = useCallback((text: string, ms = 6000) => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    setNotice(text);
    noticeTimerRef.current = setTimeout(() => setNotice(null), ms);
  }, []);

  const applyStatus = useCallback((data: {
    recording?: boolean;
    startedAt?: string;
    lastSaved?: { name: string; stepCount: number };
    recordings?: ActionMacroSummary[];
    permissionPrompt?: ActionMacroPermissionPrompt;
    warning?: string;
    error?: string;
  }, announceSave: boolean) => {
    if (Array.isArray(data.recordings)) setRecordings(data.recordings);
    if (typeof data.recording !== 'boolean') return;

    const active = data.recording === true;
    setRecording(active);
    if (active) {
      startedAtRef.current = data.startedAt ? Date.parse(data.startedAt) : Date.now();
      setElapsedMs(Date.now() - startedAtRef.current);
    } else if (announceSave && data.warning) {
      showNotice(data.warning, 10000);
    } else if (announceSave && data.lastSaved) {
      showNotice(`Saved "${data.lastSaved.name}" (${data.lastSaved.stepCount} steps)`);
    } else if (announceSave && data.error) {
      showNotice(data.error, 10000);
    }
  }, [showNotice]);

  const refreshStatus = useCallback(async (announceSave = false) => {
    const res = await fetch('/api/action-macro');
    const data = await res.json().catch(() => ({}));
    if (res.ok) applyStatus(data, announceSave);
    return data;
  }, [applyStatus]);

  const fetchRecording = useCallback(async (name: string): Promise<ActionMacroRecording> => {
    const res = await fetch('/api/action-macro', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get', name }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Could not read macro');
    return data as ActionMacroRecording;
  }, []);

  const attachSavedRecording = useCallback(async (name: string) => {
    const recording = await fetchRecording(name);
    onAttachRecording?.(recording);
    onEnableComputerControl?.();
    setSelectedName(recording.name);
    setSelectedRecording(recording);
    setOpen(true);
    showNotice(`Saved and attached "${recording.name}" to context`);
  }, [fetchRecording, onAttachRecording, onEnableComputerControl, showNotice]);

  const presentPermissionPrompt = useCallback(async (prompt?: ActionMacroPermissionPrompt | null) => {
    if (!prompt) return false;
    const inlineText = `${prompt.title}: ${prompt.message} ${prompt.detail}`;
    try {
      const result = await window.claudeSessions?.showActionMacroPermission?.(prompt.kind);
      if (result === 'opened') {
        showNotice('After enabling the permission, quit and reopen Cortex, then try Action macro again.', 12000);
      } else {
        showNotice(inlineText, 14000);
      }
    } catch {
      showNotice(inlineText, 14000);
    }
    return true;
  }, [showNotice]);

  // Pick up an already-running recorder on mount (e.g. started by an agent).
  useEffect(() => {
    let cancelled = false;
    fetch('/api/action-macro')
      .then((res) => res.json())
      .then((data) => { if (!cancelled) applyStatus(data, false); })
      .catch(() => { });
    return () => {
      cancelled = true;
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, [applyStatus]);

  useEffect(() => {
    if (!open) return;
    void refreshStatus(false);
  }, [open, refreshStatus]);

  useEffect(() => {
    if (!open) return;
    if (!recordings.length) {
      setSelectedName(null);
      setSelectedRecording(null);
      setRenaming(false);
      setRenameDraft('');
      return;
    }
    if (!selectedName || !recordings.some((item) => item.name === selectedName)) {
      setSelectedName(recordings[0].name);
    }
  }, [open, recordings, selectedName]);

  useEffect(() => {
    setRenaming(false);
    setRenameDraft('');
  }, [selectedName]);

  useEffect(() => {
    if (!open || !selectedName) return;
    let cancelled = false;
    setLoadingRecording(true);
    fetchRecording(selectedName)
      .then((recording) => {
        if (!cancelled) setSelectedRecording(recording);
      })
      .catch((err) => {
        if (!cancelled) {
          setSelectedRecording(null);
          showNotice(err instanceof Error ? err.message : 'Could not read macro', 9000);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingRecording(false);
      });
    return () => { cancelled = true; };
  }, [fetchRecording, open, selectedName, showNotice]);

  // While recording: tick the elapsed label and poll for external stops
  // (agent stop_recording, the 15-minute auto-stop, a crash).
  useEffect(() => {
    if (!recording) return;
    const tick = setInterval(() => setElapsedMs(Date.now() - startedAtRef.current), 1000);
    const poll = setInterval(() => {
      refreshStatus(true)
        .then((data) => {
          if (data?.recording === false && data?.lastSaved?.name) {
            attachSavedRecording(data.lastSaved.name).catch((err) => {
              showNotice(err instanceof Error ? err.message : 'Could not attach latest macro', 9000);
            });
          }
        })
        .catch(() => { });
    }, 2000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [attachSavedRecording, recording, refreshStatus, showNotice]);

  const toggle = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (!recording) {
        const status = await refreshStatus(false);
        if (await presentPermissionPrompt(status?.permissionPrompt)) return;
      }
      const res = await fetch('/api/action-macro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: recording ? 'stop' : 'start' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (await presentPermissionPrompt(data?.permissionPrompt)) return;
        throw new Error(data?.error || 'action-macro request failed');
      }
      if (data?.recording || data?.lastSaved) onEnableComputerControl?.();
      applyStatus(data, true);
      if (data?.lastSaved?.name) {
        await attachSavedRecording(data.lastSaved.name);
      }
    } catch (e: any) {
      showNotice(e?.message || 'Action macro failed', 9000);
      // Re-sync in case the button state drifted from the recorder.
      refreshStatus(false).catch(() => { });
    } finally {
      setBusy(false);
    }
  }, [attachSavedRecording, busy, recording, applyStatus, showNotice, onEnableComputerControl, refreshStatus, presentPermissionPrompt]);

  const attachSelected = useCallback(() => {
    if (!selectedRecording) return;
    onAttachRecording?.(selectedRecording);
    onEnableComputerControl?.();
    showNotice(`Attached "${selectedRecording.name}" to context`);
    setOpen(false);
  }, [onAttachRecording, onEnableComputerControl, selectedRecording, showNotice]);

  const clearAttached = useCallback(() => {
    onClearAttached?.();
    showNotice('Removed macro from context');
  }, [onClearAttached, showNotice]);

  const beginRenameSelected = useCallback(() => {
    if (!selectedRecording || renameBusy) return;
    setRenameDraft(selectedRecording.name);
    setRenaming(true);
  }, [renameBusy, selectedRecording]);

  const cancelRenameSelected = useCallback(() => {
    setRenaming(false);
    setRenameDraft('');
  }, []);

  const saveRenameSelected = useCallback(async () => {
    if (!selectedRecording || renameBusy) return;
    const nextName = renameDraft.trim();
    if (!nextName || nextName === selectedRecording.name) return;
    setRenameBusy(true);
    try {
      const wasAttached = attachedName === selectedRecording.name;
      const res = await fetch('/api/action-macro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rename', name: selectedRecording.name, newName: nextName }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Could not rename macro');
      if (Array.isArray(data.recordings)) setRecordings(data.recordings);
      const recording = data.recording as ActionMacroRecording | undefined;
      if (recording?.name) {
        setSelectedName(recording.name);
        setSelectedRecording(recording);
        if (wasAttached) onAttachRecording?.(recording);
        showNotice(`Renamed "${data.renamed || selectedRecording.name}" to "${recording.name}"`);
      } else {
        await refreshStatus(false);
        showNotice(`Renamed "${selectedRecording.name}"`);
      }
      setRenaming(false);
      setRenameDraft('');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not rename macro', 9000);
    } finally {
      setRenameBusy(false);
    }
  }, [attachedName, onAttachRecording, refreshStatus, renameBusy, renameDraft, selectedRecording, showNotice]);

  const deleteSelected = useCallback(async () => {
    if (!selectedName || deleteBusy) return;
    const ok = window.confirm(ui('deleteMacroValue', { value: selectedName }));
    if (!ok) return;
    setDeleteBusy(true);
    try {
      const res = await fetch('/api/action-macro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', name: selectedName }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Could not delete macro');
      if (attachedName === selectedName) onClearAttached?.();
      if (Array.isArray(data.recordings)) setRecordings(data.recordings);
      setSelectedRecording(null);
      setSelectedName(data.recordings?.[0]?.name ?? null);
      showNotice(`Deleted "${data.deleted || selectedName}"`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete macro', 9000);
    } finally {
      setDeleteBusy(false);
    }
  }, [ui, attachedName, deleteBusy, onClearAttached, selectedName, showNotice]);

  const minutes = Math.floor(elapsedMs / 60000);
  const seconds = Math.floor((elapsedMs % 60000) / 1000);
  return (
    <div className="action-macro-control">
      <ActionMacroControls recording={recording} busy={busy} recordingLabel={`Rec ${minutes}:${String(seconds).padStart(2, '0')}`}
        attachedName={attachedName} recordsCount={recordings.length} open={open}
        onToggleRecording={toggle} onToggleRecords={() => setOpen(value => !value)} />
      {notice && (
        <span className="action-macro-notice" role="status" aria-live="polite">
          {notice}
        </span>
      )}
      {open && (
        <ActionMacroRecordsModal
          recordings={recordings} selectedName={selectedName} selected={selectedRecording} loading={loadingRecording}
          attachedName={attachedName} renaming={renaming} renameDraft={renameDraft} renameBusy={renameBusy} deleteBusy={deleteBusy}
          onSelect={setSelectedName} onRenameDraft={setRenameDraft} onBeginRename={beginRenameSelected}
          onCancelRename={cancelRenameSelected} onSaveRename={() => void saveRenameSelected()}
          onAttach={attachSelected} onClearAttached={clearAttached} onDelete={() => void deleteSelected()}
          onClose={() => setOpen(false)} />
      )}
    </div>
  );
}
