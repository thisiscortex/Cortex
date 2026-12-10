'use client';
import { useEffect } from 'react';
import { handleSidebarAgentCommand } from '../sidebarAgent';

export function useSidebarAgent() {
  useEffect(() => {
    const bridge = window.claudeSessions?.sidebarAgent;
    return bridge?.onRequest(({ id, command, expiresAt }) => {
      if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) { bridge.respond(id, { ok: false, error: 'Sidebar request expired.' }); return; }
      try { bridge.respond(id, handleSidebarAgentCommand(command)); }
      catch (error) { bridge.respond(id, { ok: false, error: error instanceof Error ? error.message : 'Sidebar operation failed.' }); }
    });
  }, []);
}
