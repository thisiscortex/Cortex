'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Blocks, ChevronLeft, ExternalLink, KeyRound, PackageCheck, Plug, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { AppOverlay } from './NativeViewOcclusion';
import FeatureErrorBlock from './error-recovery/FeatureErrorBlock';
import { observedFetch } from '@/lib/observability/observed-fetch';
import { openExternalUrl } from '@/lib/browser-actions';
import McpSourceTabs, { type McpSource } from './user-mcps/McpSourceTabs';
import UserMcpsPanel from './user-mcps/UserMcpsPanel';
import directoryStyles from './mcp-manager/directory.module.css';
import DirectoryBrowse, { type BrowseItem } from './mcp-manager/DirectoryBrowse';
import DirectoryRow from './mcp-manager/DirectoryRow';
import DirectorySection from './mcp-manager/DirectorySection';

// Client mirrors of lib/mcp.ts types (kept separate so this client module
// doesn't import the child_process-backed server code).
type McpTransport = 'stdio' | 'http';
type McpStatus = 'connected' | 'failed' | 'pending' | 'disabled' | 'needs_auth' | 'unknown';

interface McpServer {
  name: string;
  transport: McpTransport;
  command?: string;
  url?: string;
  status: McpStatus;
  removable: boolean;
  pluginId?: string;
  managedBy?: 'claude.ai';
}

interface DirectoryEntry {
  id: string;
  slug: string;
  name: string;
  oneLiner: string;
  description: string;
  iconUrl?: string;
  fallbackIconUrl?: string;
  authorName?: string;
  toolNames: string[];
  categories: string[];
  worksWithClaudeCode: boolean;
  kind: 'remote' | 'local';
  transport?: McpTransport;
  url?: string;
  authRequired: boolean;
  brokered: boolean;
  directoryUrl?: string;
  installCommand?: string;
  localPreset?: 'filesystem';
  installName: string;
}

// A Desktop Extension (.mcpb/.dxt) installed into Claude Desktop, read from its
// "Claude Extensions" folder. Local (stdio) directory servers are connected by
// handing off to Desktop's installer, so we match these against directory
// entries to detect when the hand-off completed.
interface DesktopExtension {
  folder: string;
  name?: string;
  displayName?: string;
  version?: string;
}

// True when an installed Desktop extension corresponds to a directory entry.
// Desktop names the install folder by the directory id, and the bundled
// manifest carries name/display_name; match on any of those (normalized).
function desktopExtensionForEntry(
  entry: Pick<DirectoryEntry, 'id' | 'slug' | 'name'>,
  extensions: DesktopExtension[],
): DesktopExtension | null {
  const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const targets = new Set([norm(entry.id), norm(entry.slug), norm(entry.name)].filter(Boolean));
  if (!targets.size) return null;
  return (
    extensions.find((ext) =>
      [norm(ext.folder), norm(ext.displayName), norm(ext.name)].some((c) => c && targets.has(c)),
    ) || null
  );
}

interface InstalledListItem {
  key: string;
  label: string;
  subtitle: string;
  icon?: Pick<DirectoryEntry, 'iconUrl' | 'fallbackIconUrl' | 'name'>;
  server: McpServer;
  chips: string[];
  onClick: () => void;
}

// Subset of the Electron PTY bridge (window.claudeSessions.terminal) used to run
// the interactive `claude mcp login` (it requires a TTY).
interface TerminalApi {
  create: (options?: Record<string, unknown>) => Promise<{ id: string }>;
  write: (id: string, data: string) => Promise<unknown>;
  kill: (id: string) => Promise<unknown>;
  onData: (cb: (payload: { id: string; data: string }) => void) => () => void;
  onExit: (cb: (payload: { id: string }) => void) => () => void;
}

function terminalApi(): TerminalApi | undefined {
  return (window as unknown as { claudeSessions?: { terminal?: TerminalApi } }).claudeSessions?.terminal;
}

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}

function hasCompletedAuth(text: string): boolean {
  return /authenticated with|tools are now available|authorization complete|authentication complete/i.test(text);
}

function normalizedConnectorName(value: string): string {
  return value
    .replace(/^claude\.ai\s+/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function directoryInstalledServer(entry: DirectoryEntry, installed: McpServer[]): McpServer | null {
  const direct = installed.find((server) => server.name === entry.installName);
  if (direct) return direct;
  if (!entry.brokered) return null;
  const wanted = normalizedConnectorName(entry.name);
  return installed.find((server) =>
    server.managedBy === 'claude.ai' && normalizedConnectorName(server.name) === wanted
  ) || null;
}

type PluginAction = 'enable' | 'disable' | 'uninstall';
type PluginManageAction = PluginAction | 'install';
type McpManagerInitialView = 'mcp' | 'plugins';

interface PluginEntry {
  id: string;
  name: string;
  marketplace: string;
  version?: string;
  description?: string;
  installed: boolean;
  enabled: boolean;
  installPolicy?: string;
  authPolicy?: string;
  appId?: string;
  appUrl?: string;
  appAccessible?: boolean;
  appConnected?: boolean;
  appConnectionError?: string;
  logoUrl?: string;
  displayName?: string;
  longDescription?: string;
  developerName?: string;
  category?: string;
  featured?: boolean;
}

const STATUS_LABEL: Record<McpStatus, string> = {
  connected: 'Connected',
  failed: 'Failed',
  pending: 'Pending',
  disabled: 'Disabled',
  needs_auth: 'Needs sign-in',
  unknown: 'Configured',
};

type McpToolingProvider = 'claude' | 'codex' | 'meta';

const PROVIDER_LABEL: Record<McpToolingProvider, string> = {
  claude: 'Claude',
  codex: 'Codex',
  meta: 'Meta',
};

function pluginNeedsAuth(plugin: PluginEntry): boolean {
  return plugin.authPolicy === 'ON_INSTALL' && !!plugin.appUrl && plugin.appConnected === false;
}

function pluginAuthCheckFailed(plugin: PluginEntry): boolean {
  return plugin.authPolicy === 'ON_INSTALL' && !!plugin.appUrl && plugin.appConnected === undefined;
}

function pluginStatusLabel(plugin: PluginEntry): string {
  if (pluginAuthCheckFailed(plugin)) return 'Status unavailable';
  if (pluginNeedsAuth(plugin)) return 'Connect';
  if (!plugin.installed) return 'Available';
  if (!plugin.enabled) return 'Disabled';
  return 'Connected';
}

function pluginStatusKind(plugin: PluginEntry): McpStatus {
  if (pluginAuthCheckFailed(plugin)) return 'failed';
  if (pluginNeedsAuth(plugin)) return 'disabled';
  if (plugin.installed && plugin.enabled) return 'connected';
  return 'disabled';
}

function humanizePolicy(value?: string): string {
  if (!value) return '';
  return value
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(' ');
}

function installPolicyTone(value?: string): 'ok' | 'info' | 'muted' {
  const normalized = value?.toUpperCase();
  if (normalized === 'AVAILABLE' || normalized === 'INSTALLED') return 'ok';
  if (normalized === 'DISABLED' || normalized === 'UNAVAILABLE') return 'muted';
  return 'info';
}

function authPolicyTone(plugin: PluginEntry): 'ok' | 'warn' | 'muted' {
  if (!plugin.authPolicy) return 'muted';
  if (pluginAuthCheckFailed(plugin)) return 'warn';
  if (pluginNeedsAuth(plugin)) return 'warn';
  return plugin.authPolicy === 'ON_INSTALL' ? 'ok' : 'muted';
}

// The `/mcp` directory browser: a searchable catalog of installable MCP servers
// (Anthropic directory) plus the servers already configured. Connecting installs
// via `claude mcp add`; auth_required servers then open an OAuth flow in the
// browser. Directory + connect are Claude-only; Codex shows just its installed
// list. All mutations round-trip through /api/mcp*.
export default function McpManagerModal({
  provider,
  open,
  initialView = 'mcp',
  onClose,
  onCreateUserMcp,
}: {
  provider: McpToolingProvider;
  open: boolean;
  initialView?: McpManagerInitialView;
  onClose: () => void;
  // Starts the mcp-creator conversation; the "My MCPs" popup hides its create button without it.
  onCreateUserMcp?: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('mcpManager');
  const supportsDirectory = provider === 'claude';

  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [installed, setInstalled] = useState<McpServer[]>([]);
  const [plugins, setPlugins] = useState<PluginEntry[]>([]);
  // Desktop Extensions installed in Claude Desktop, plus whether Desktop is
  // present at all — used to drive the local (stdio) hand-off flow.
  const [desktopExtensions, setDesktopExtensions] = useState<DesktopExtension[]>([]);
  const [desktopAvailable, setDesktopAvailable] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pluginsLoading, setPluginsLoading] = useState(false);
  const [hasLoadedPlugins, setHasLoadedPlugins] = useState(false);
  const [pluginLoadError, setPluginLoadError] = useState<string | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorOperationId, setErrorOperationId] = useState(() => crypto.randomUUID());
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'all' | 'installed' | 'plugins'>(initialView === 'plugins' ? 'plugins' : 'all');

  // Detail view: a directory entry, or an installed server with no directory
  // match (manually-added, plugin, etc.). Null → grid.
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailServer, setDetailServer] = useState<string | null>(null);
  const [detailPlugin, setDetailPlugin] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  // MCP section: servers the provider has configured, or the ones the user created.
  const [mcpSource, setMcpSource] = useState<McpSource>('provider');
  const [userMcpsRefreshKey, setUserMcpsRefreshKey] = useState(0);
  const [confirmPlugin, setConfirmPlugin] = useState<{ name: string; pluginId: string; disabled: boolean } | null>(null);

  const cardRef = useRef<HTMLDivElement>(null);
  const pluginRequest = useRef<AbortController | null>(null);
  const pluginAuthGeneration = useRef(0);
  const showError = useCallback((value: unknown, fallback: string) => {
    setErrorOperationId(crypto.randomUUID());
    setError(value instanceof Error ? value.message : fallback);
  }, []);

  const loadInstalled = useCallback(async (options: { refresh?: boolean } = {}) => {
    const res = await observedFetch(`/api/mcp?provider=${provider}${options.refresh ? '&refresh=1' : ''}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    const servers = Array.isArray(data.servers) ? data.servers : [];
    setInstalled(servers);
    return servers as McpServer[];
  }, [provider]);

  const loadDesktopExtensions = useCallback(async () => {
    try {
      const res = await observedFetch('/api/mcp/desktop');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return [] as DesktopExtension[];
      const exts = Array.isArray(data.extensions) ? (data.extensions as DesktopExtension[]) : [];
      setDesktopExtensions(exts);
      setDesktopAvailable(!!data.desktopInstalled);
      return exts;
    } catch {
      return [] as DesktopExtension[];
    }
  }, []);

  const loadPlugins = useCallback(async (options: { refresh?: boolean; reportFailure?: boolean } = {}) => {
    pluginRequest.current?.abort();
    const request = new AbortController();
    pluginRequest.current = request;
    setPluginsLoading(true);
    try {
      const res = await observedFetch(`/api/mcp/plugin?provider=${provider}${options.refresh ? '&refresh=1' : ''}`, { signal: request.signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.plugins)) throw new Error(data?.error || 'Could not load the plugin catalog.');
      const next = data.plugins as PluginEntry[];
      if (pluginRequest.current === request) {
        setPlugins(next);
        setPluginLoadError(null);
      }
      return next;
    } catch (error) {
      if (options.reportFailure && pluginRequest.current === request) {
        setErrorOperationId(crypto.randomUUID());
        setPluginLoadError(error instanceof Error ? error.message : 'Could not load the plugin catalog.');
      }
      throw error;
    } finally {
      if (pluginRequest.current === request) {
        pluginRequest.current = null;
        setHasLoadedPlugins(true);
        setPluginsLoading(false);
      }
    }
  }, [provider]);

  const load = useCallback(async (options: { refresh?: boolean } = {}) => {
    setLoading(true);
    setError(null);
    const pluginsReady = loadPlugins({ ...options, reportFailure: true }).then(() => true, () => false);
    try {
      const tasks: Promise<unknown>[] = [loadInstalled(options)];
      if (supportsDirectory) {
        tasks.push(loadDesktopExtensions());
      }
      if (supportsDirectory) {
        tasks.push(
          observedFetch('/api/mcp/directory')
            .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
            .then(({ ok, d }) => {
              if (ok) setDirectory(Array.isArray(d.servers) ? d.servers : []);
            }),
        );
      }
      await Promise.all(tasks);
      setHasLoaded(true);
      return await pluginsReady;
    } catch (e) {
      showError(e, 'Could not load MCP servers');
      setHasLoaded(true);
      return false;
    } finally {
      setLoading(false);
    }
  }, [loadInstalled, loadPlugins, loadDesktopExtensions, supportsDirectory, showError]);

  useEffect(() => {
    if (open) {
      setShowAdd(false);
      setConfirmPlugin(null);
      setDetailId(null);
      setDetailServer(null);
      setDetailPlugin(null);
      setNotice(null);
      setSearch('');
      setMcpSource('provider');
      setHasLoaded(false);
      setHasLoadedPlugins(false);
      setPluginLoadError(null);
      setTab(initialView === 'plugins' ? 'plugins' : supportsDirectory ? 'all' : 'installed');
      load();
      const t = setTimeout(() => cardRef.current?.focus(), 0);
      return () => {
        clearTimeout(t);
        pluginRequest.current?.abort();
        pluginRequest.current = null;
        pluginAuthGeneration.current++;
      };
    }
  }, [open, load, supportsDirectory, initialView]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const installedByName = useMemo(() => {
    const m = new Map<string, McpServer>();
    for (const s of installed) m.set(s.name, s);
    return m;
  }, [installed]);

  const installedForEntry = useCallback((entry: DirectoryEntry) => directoryInstalledServer(entry, installed), [installed]);

  const desktopExtensionForEntryCb = useCallback(
    (entry: DirectoryEntry) => desktopExtensionForEntry(entry, desktopExtensions),
    [desktopExtensions],
  );

  const disconnect = useCallback(
    async (name: string) => {
      setBusy(true);
      setError(null);
      try {
        const res = await observedFetch(`/api/mcp?provider=${provider}&name=${encodeURIComponent(name)}`, { method: 'DELETE' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
        setInstalled(Array.isArray(data.servers) ? data.servers : []);
        setDetailServer(null);
      } catch (e) {
        showError(e, 'Could not disconnect server');
      } finally {
        setBusy(false);
      }
    },
    [provider, showError],
  );

  // Runs the interactive `claude mcp login` in the app's PTY (it needs a TTY).
  // The CLI opens the external browser and owns the localhost callback; we keep
  // refreshing MCP state while it runs and again when auth completes.
  const runLogin = useCallback(
    async (name: string, label: string) => {
      const cmd = `claude mcp login ${name}`;
      const term = terminalApi();
      if (!term) {
        setNotice(`To finish signing in, run this in a terminal:  ${cmd}`);
        return;
      }
      setNotice(`Signing in to ${label}… your browser should open. Complete it there, then this list refreshes.`);
      try {
        const created = await term.create({});
        const id = created?.id;
        if (!id) throw new Error('no terminal session id');
        let done = false;
        let authSeen = false;
        let output = '';
        let offData = () => {};
        let offExit = () => {};
        let statusPollTimer: ReturnType<typeof setInterval> | null = null;
        let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
        const refreshTimers = new Set<ReturnType<typeof setTimeout>>();
        const cleanup = () => {
          offData();
          offExit();
          if (statusPollTimer) clearInterval(statusPollTimer);
          if (timeoutTimer) clearTimeout(timeoutTimer);
          for (const timer of refreshTimers) clearTimeout(timer);
          refreshTimers.clear();
        };
        const refreshSoon = (delayMs: number) => {
          const timer = setTimeout(() => {
            refreshTimers.delete(timer);
            load({ refresh: true }).catch(() => {});
          }, delayMs);
          refreshTimers.add(timer);
        };
        const finish = () => {
          if (done) return;
          done = true;
          cleanup();
          term.kill(id).catch(() => {});
          load({ refresh: true }).catch(() => {});
          setNotice(authSeen
            ? `Done signing in to ${label}.`
            : `Done signing in to ${label}. If it still shows Failed, wait a moment and hit Refresh.`);
        };
        offData = term.onData((p) => {
          if (p.id !== id) return;
          output = `${output}${stripAnsi(p.data)}`.slice(-12000);
          if (!authSeen && hasCompletedAuth(output)) {
            authSeen = true;
            setNotice(`Finishing sign-in to ${label}…`);
            load({ refresh: true }).catch(() => {});
            refreshSoon(1500);
            refreshSoon(4000);
          }
        });
        offExit = term.onExit((p) => p.id === id && finish());
        statusPollTimer = setInterval(() => load({ refresh: true }).catch(() => {}), 2500);
        // `; exit` closes the shell when login finishes, so onExit fires.
        await term.write(id, `${cmd}; exit\r`);
        timeoutTimer = setTimeout(finish, 180_000);
      } catch (e) {
        // Surface the real reason and always leave a runnable command behind.
        const why = e instanceof Error ? e.message : String(e);
        setNotice(`Couldn’t open the sign-in terminal (${why}). Open the Terminal panel and run:  ${cmd}`);
      }
    },
    [load],
  );

  const connect = useCallback(
    async (entry: DirectoryEntry) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const res = await observedFetch('/api/mcp/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: entry.id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
        setInstalled(Array.isArray(data.servers) ? data.servers : []);
        if (data.status === 'auth_required' && data.name) {
          await runLogin(data.name, entry.name);
        }
      } catch (e) {
        showError(e, 'Could not connect server');
      } finally {
        setBusy(false);
      }
    },
    [runLogin, showError],
  );

  const connectBrokered = useCallback(async (entry: DirectoryEntry) => {
    setBusy(true);
    setError(null);
    const url = entry.directoryUrl || 'https://claude.ai/directory';
    window.open(url, '_blank', 'noopener,noreferrer');
    setNotice(`Connect ${entry.name} in claude.ai. This list will refresh automatically when it syncs.`);

    const deadline = Date.now() + 180_000;
    const poll = async (): Promise<boolean> => {
      const servers = await loadInstalled({ refresh: true });
      return !!directoryInstalledServer(entry, servers);
    };

    try {
      if (await poll()) {
        setNotice(`${entry.name} is connected from claude.ai.`);
        return;
      }
      await new Promise<void>((resolve) => {
        const timer = setInterval(() => {
          poll()
            .then((connected) => {
              if (connected) {
                clearInterval(timer);
                setNotice(`${entry.name} is connected from claude.ai.`);
                resolve();
              } else if (Date.now() > deadline) {
                clearInterval(timer);
                setNotice(`Still waiting for ${entry.name}. Finish connecting it in claude.ai, then hit Refresh.`);
                resolve();
              }
            })
            .catch(() => {
              if (Date.now() > deadline) {
                clearInterval(timer);
                resolve();
              }
            });
        }, 2500);
      });
    } finally {
      setBusy(false);
    }
  }, [loadInstalled]);

  // Local (stdio) directory servers install as Claude Desktop Extensions. Hand
  // off to Desktop's native installer (which prompts for the extension's own
  // config), then poll the installed-extensions list until it shows up.
  const connectDesktop = useCallback(
    async (entry: DirectoryEntry) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const res = await observedFetch('/api/claude-desktop/open', { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data?.ok === false) {
          throw new Error(
            data?.error?.includes('not installed')
              ? 'Claude Desktop isn’t installed. Install it from claude.com/download, then try again.'
              : data?.error || 'Could not open Claude Desktop',
          );
        }
      } catch (e) {
        showError(e, 'Could not open Claude Desktop');
        setBusy(false);
        return;
      }

      setNotice(`Install ${entry.name} in Claude Desktop → Extensions. This updates automatically once it’s installed.`);

      const deadline = Date.now() + 180_000;
      const poll = async (): Promise<boolean> => {
        const exts = await loadDesktopExtensions();
        return !!desktopExtensionForEntry(entry, exts);
      };
      try {
        if (await poll()) {
          setNotice(`${entry.name} is installed in Claude Desktop.`);
          return;
        }
        await new Promise<void>((resolve) => {
          const timer = setInterval(() => {
            poll()
              .then((done) => {
                if (done) {
                  clearInterval(timer);
                  setNotice(`${entry.name} is installed in Claude Desktop.`);
                  resolve();
                } else if (Date.now() > deadline) {
                  clearInterval(timer);
                  setNotice(`Still waiting for ${entry.name}. Finish installing it in Claude Desktop, then hit Refresh.`);
                  resolve();
                }
              })
              .catch(() => {
                if (Date.now() > deadline) {
                  clearInterval(timer);
                  resolve();
                }
              });
          }, 2500);
        });
      } finally {
        setBusy(false);
      }
    },
    [loadDesktopExtensions, showError],
  );

  const openPluginAuth = useCallback((plugin: PluginEntry) => {
    if (!plugin.appUrl) return;
    // The system browser, where ChatGPT is usually signed in already. In the
    // desktop app window.open lands in the internal browser, which this modal
    // hides and which has no ChatGPT session of its own.
    void openExternalUrl(plugin.appUrl);
    setNotice(`Connect ${plugin.displayName || plugin.name} in ChatGPT. This list will refresh automatically when sign-in completes.`);

    const deadline = Date.now() + 180_000;
    const generation = ++pluginAuthGeneration.current;
    const poll = async (): Promise<boolean> => {
      const next = await loadPlugins({ refresh: true });
      const current = next.find((p) => p.id === plugin.id);
      return current?.appConnected === true;
    };

    const check = async () => {
      if (generation !== pluginAuthGeneration.current) return;
      try {
        const connected = await poll();
        if (generation !== pluginAuthGeneration.current) return;
        if (connected) {
          setNotice(`${plugin.displayName || plugin.name} is connected.`);
          return;
        }
      } catch {
        // Keep polling until the deadline; transient API failures are shown in
        // the plugin status returned by loadPlugins.
      }
      if (generation !== pluginAuthGeneration.current) return;
      if (Date.now() > deadline) {
        setNotice(`Still waiting for ${plugin.displayName || plugin.name}. Finish connecting it in ChatGPT, then hit Refresh.`);
        return;
      }
      setTimeout(check, 2500);
    };
    check().catch(() => {});
  }, [loadPlugins]);

  const managePluginNow = useCallback(async (pluginId: string, action: PluginManageAction) => {
    setBusy(true);
    setError(null);
    try {
      const res = await observedFetch(`/api/mcp/plugin?provider=${provider}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plugin: pluginId, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setInstalled(Array.isArray(data.servers) ? data.servers : []);
      const nextPlugins = Array.isArray(data.plugins) ? data.plugins : [];
      setPlugins(nextPlugins);
      setConfirmPlugin(null);
      setDetailServer(null);
      if (action === 'uninstall') {
        setDetailPlugin(null);
      }
      const nextPlugin = nextPlugins.find((p: PluginEntry) => p.id === pluginId);
      if (
        action === 'install' &&
        nextPlugin?.appUrl &&
        nextPlugin.authPolicy === 'ON_INSTALL' &&
        nextPlugin.appConnected !== true
      ) {
        openPluginAuth(nextPlugin);
      }
    } catch (e) {
      showError(e, 'Could not update plugin');
    } finally {
      setBusy(false);
    }
  }, [openPluginAuth, provider, showError]);

  // Installed servers with no directory match (manually-added, plugins, etc.),
  // so they stay manageable in the Installed tab.
  const orphanInstalled = useMemo(() => {
    const directoryNames = new Set(directory.map((e) => e.installName));
    return installed.filter((s) =>
      !directoryNames.has(s.name) && !directory.some((entry) => directoryInstalledServer(entry, [s]))
    );
  }, [installed, directory]);

  const filteredOrphans = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (tab !== 'installed') return [];
    return q ? orphanInstalled.filter((s) => s.name.toLowerCase().includes(q)) : orphanInstalled;
  }, [orphanInstalled, tab, search]);

  // Claude-style browse model for the MCP provider tab: every directory entry
  // plus installed servers that have no directory match, as flat rows.
  const connectorItems = useMemo((): BrowseItem[] => {
    if (tab !== 'all') return [];
    const items: BrowseItem[] = directory.map((entry) => {
      const server = installedForEntry(entry);
      const badges = [
        entry.kind === 'local' ? { label: t('localChip') } : null,
        entry.brokered ? { label: t('claudeAiChip') } : entry.authRequired ? { label: t('authChip') } : null,
      ].filter((b): b is { label: string } => !!b);
      return {
        key: `dir:${entry.id}`,
        installed: !!server,
        categories: entry.categories,
        searchText: `${entry.name} ${entry.oneLiner} ${entry.categories.join(' ')} ${entry.authorName || ''}`.toLowerCase(),
        icon: <ServerIcon entry={entry} />,
        title: entry.name,
        description: entry.oneLiner || entry.description,
        meta: [entry.kind === 'local' ? t('kindLocalConnector') : t('kindConnector'), entry.authorName ? t('byAuthor', { author: entry.authorName }) : '']
          .filter(Boolean).join(' · '),
        badges,
        statusClass: server ? `mcp-status-${server.status}` : undefined,
        statusLabel: server ? STATUS_LABEL[server.status] : undefined,
        onClick: () => { setDetailId(entry.id); setNotice(null); },
      };
    });
    for (const server of orphanInstalled) {
      items.push({
        key: `inst:${server.name}`,
        installed: true,
        categories: [],
        searchText: server.name.toLowerCase(),
        icon: <div className="mcp-icon mcp-icon-fallback">{server.name.slice(0, 1).toUpperCase()}</div>,
        title: server.name,
        description: server.url || server.command || '',
        meta: [server.transport, server.pluginId ? t('kindPlugin') : ''].filter(Boolean).join(' · '),
        badges: server.managedBy === 'claude.ai' ? [{ label: t('claudeAiChip') }] : [],
        statusClass: `mcp-status-${server.status}`,
        statusLabel: STATUS_LABEL[server.status],
        onClick: () => { setDetailServer(server.name); setNotice(null); },
      });
    }
    return items;
  }, [tab, directory, orphanInstalled, installedForEntry, t]);

  const pluginItems = useMemo((): BrowseItem[] => {
    if (tab !== 'plugins') return [];
    return plugins.map((plugin) => {
      const status = pluginStatusLabel(plugin);
      const needsAttention = pluginNeedsAuth(plugin) || pluginAuthCheckFailed(plugin);
      return {
        key: plugin.id,
        installed: plugin.installed,
        categories: plugin.category ? [plugin.category] : [],
        searchText: `${plugin.displayName || ''} ${plugin.name} ${plugin.marketplace} ${plugin.description || ''} ${plugin.developerName || ''} ${plugin.id}`.toLowerCase(),
        icon: <PluginIcon plugin={plugin} />,
        title: plugin.displayName || plugin.name,
        description: plugin.description || plugin.marketplace,
        meta: [
          t('kindPlugin'),
          plugin.developerName ? t('byAuthor', { author: plugin.developerName }) : plugin.marketplace,
          plugin.version ? `v${plugin.version}` : '',
        ].filter(Boolean).join(' · '),
        badges: needsAttention ? [{ label: status, tone: 'warn' as const }] : [],
        statusClass: plugin.installed ? `mcp-status-${pluginStatusKind(plugin)}` : undefined,
        statusLabel: plugin.installed ? status : undefined,
        onClick: () => { setDetailPlugin(plugin.id); setNotice(null); },
      };
    });
  }, [tab, plugins, t]);

  const installedRows = useMemo((): InstalledListItem[] => {
    if (tab !== 'installed') return [];
    const q = search.trim().toLowerCase();
    const rows: InstalledListItem[] = [];
    for (const entry of directory) {
      const server = installedForEntry(entry);
      if (!server) continue;
      const haystack = `${entry.name} ${entry.oneLiner} ${entry.categories.join(' ')} ${server.name}`.toLowerCase();
      if (q && !haystack.includes(q)) continue;
      rows.push({
        key: `dir:${entry.id}:${server.name}`,
        label: entry.name,
        subtitle: entry.oneLiner || entry.description || server.url || server.command || '',
        icon: entry,
        server,
        chips: [
          entry.brokered ? 'claude.ai' : entry.authRequired ? 'auth' : '',
          STATUS_LABEL[server.status],
        ].filter(Boolean),
        onClick: () => { setDetailId(entry.id); setNotice(null); },
      });
    }
    for (const server of filteredOrphans) {
      rows.push({
        key: `inst:${server.name}`,
        label: server.name,
        subtitle: server.url || server.command || '',
        server,
        chips: [
          server.transport,
          server.pluginId ? 'plugin' : '',
          server.managedBy === 'claude.ai' ? 'claude.ai' : '',
        ].filter(Boolean),
        onClick: () => { setDetailServer(server.name); setNotice(null); },
      });
    }
    return rows;
  }, [directory, filteredOrphans, installedForEntry, search, tab]);

  if (!open) return null;

  const detailEntry = detailId ? directory.find((e) => e.id === detailId) : null;
  const showUserMcps = tab !== 'plugins' && mcpSource === 'mine';
  const detailInstalledServer = detailServer ? installedByName.get(detailServer) : null;
  const detailPluginEntry = detailPlugin ? plugins.find((p) => p.id === detailPlugin) : null;
  const showInitialLoading = tab === 'plugins' ? !hasLoadedPlugins
    : !hasLoaded || (loading && directory.length === 0 && installed.length === 0);
  const refreshLoading = tab === 'plugins' ? pluginsLoading : loading;
  const visibleError = tab === 'plugins' ? pluginLoadError || (detailPluginEntry || busy ? error : null) : error;

  return (
    <AppOverlay className="mcp-overlay" onClick={onClose} role="presentation">
      <div
        ref={cardRef}
        tabIndex={-1}
        className={`mcp-card mcp-card-wide ${directoryStyles.dialog}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t("title")}
      >
        <div className="mcp-head">
          <div>
            <div className="mcp-title">{t("directory")}</div>
            <div className="mcp-subtitle">{PROVIDER_LABEL[provider]}</div>
          </div>
          <div className="mcp-head-actions">
            <button
              type="button"
              className="mcp-icon-btn"
              onClick={() => (showUserMcps ? setUserMcpsRefreshKey((key) => key + 1) : load({ refresh: true }))}
              title={t("refresh")}
              aria-label={t("refresh")}
              disabled={refreshLoading}
            >
              <RefreshCw size={16} className={refreshLoading ? 'mcp-spin' : undefined} />
            </button>
            <button type="button" className="mcp-icon-btn" onClick={onClose} title={t("close")} aria-label={t("close")}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="mcp-layout">
          <aside className="mcp-sidebar" aria-label={t("directorySections")}>
            <button
              type="button"
              className={`mcp-side-item${tab === 'plugins' ? '' : ' active'}`}
              onClick={() => {
                setTab(supportsDirectory ? 'all' : 'installed');
                setDetailId(null);
                setDetailServer(null);
                setDetailPlugin(null);
                setShowAdd(false);
                setNotice(null);
              }}
            >
              <Blocks size={16} /> MCP
            </button>
            <button
              type="button"
              className={`mcp-side-item${tab === 'plugins' ? ' active' : ''}`}
              onClick={() => {
                setTab('plugins');
                setDetailId(null);
                setDetailServer(null);
                setDetailPlugin(null);
                setShowAdd(false);
                setNotice(null);
              }}
            >
              <Plug size={16} /> {ui('plugins')}
            </button>
          </aside>

          <main className="mcp-main">
            {visibleError && (
              <FeatureErrorBlock
                message={visibleError}
                target={{ feature: 'mcp-operation', operationId: errorOperationId, provider }}
                operation="MCP/plugin manager"
                onRetry={() => void load({ refresh: true })}
                onSelfFix={async () => {
                  const recovered = await load({ refresh: true });
                  if (!recovered) throw new Error('Could not refresh MCP state from the provider.');
                  return 'MCP and plugin state refreshed from the provider.';
                }}
                compact
              />
            )}
            {notice && <div className="mcp-notice">{notice}</div>}

            {detailEntry ? (
          <DirectoryDetail
            entry={detailEntry}
            installedServer={installedForEntry(detailEntry)}
            desktopExtension={desktopExtensionForEntryCb(detailEntry)}
            desktopAvailable={desktopAvailable}
            busy={busy}
            onBack={() => setDetailId(null)}
            onConnect={() => connect(detailEntry)}
            onDisconnect={() => {
              const server = installedForEntry(detailEntry);
              if (server) disconnect(server.name);
            }}
            onSignIn={() => runLogin(detailEntry.installName, detailEntry.name)}
            onConnectBrokered={() => connectBrokered(detailEntry)}
            onConnectDesktop={() => connectDesktop(detailEntry)}
            onOpenExternal={onClose}
          />
        ) : detailInstalledServer ? (
          <InstalledDetail
            server={detailInstalledServer}
            busy={busy}
            onBack={() => setDetailServer(null)}
            onDisconnect={() => disconnect(detailInstalledServer.name)}
            onManagePlugin={(disabled) =>
              detailInstalledServer.pluginId &&
              setConfirmPlugin({ name: detailInstalledServer.name, pluginId: detailInstalledServer.pluginId, disabled })
            }
          />
        ) : detailPluginEntry ? (
          <PluginDetail
            plugin={detailPluginEntry}
            provider={provider}
            busy={busy}
            onBack={() => setDetailPlugin(null)}
            onInstall={() => managePluginNow(detailPluginEntry.id, 'install')}
            onSignIn={() => openPluginAuth(detailPluginEntry)}
            onEnable={() => managePluginNow(detailPluginEntry.id, 'enable')}
            onDisable={() => managePluginNow(detailPluginEntry.id, 'disable')}
            onUninstall={() => managePluginNow(detailPluginEntry.id, 'uninstall')}
          />
        ) : showAdd ? (
          <AddServerForm
            provider={provider}
            onCancel={() => setShowAdd(false)}
            onAdded={(next) => {
              setInstalled(next);
              setShowAdd(false);
            }}
            onError={(message) => {
              if (message) showError(new Error(message), 'Could not add MCP server');
              else setError(null);
            }}
          />
        ) : (
          <>
            {tab !== 'plugins' && <McpSourceTabs value={mcpSource} onChange={setMcpSource} />}
            {showUserMcps ? (
              <UserMcpsPanel
                refreshKey={userMcpsRefreshKey}
                diagnosticProvider={provider}
                onCreate={onCreateUserMcp}
                onChanged={() => { void loadInstalled({ refresh: true }).catch(() => {}); }}
              />
            ) : (
            <>
            <div className="mcp-toolbar">
              <div className="mcp-searchbox">
                <Search size={15} />
                <input
                  aria-label={tab === 'plugins' ? t('searchPlugins') : supportsDirectory ? t('searchConnectors') : t('searchServers')}
                  placeholder={tab === 'plugins' ? t('searchPlugins') : supportsDirectory ? t('searchConnectors') : t('searchServers')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  spellCheck={false}
                />
              </div>
              {tab !== 'plugins' && (
                <button type="button" className="mcp-btn mcp-btn-sm" onClick={() => { setError(null); setShowAdd(true); }}>
                  <Plus size={15} /> {ui('addManually')}
                </button>
              )}
            </div>

            <div className={tab === 'installed' ? 'mcp-grid mcp-grid-installed' : tab === 'all' || tab === 'plugins' ? directoryStyles.browsePane : 'mcp-grid'}>
              {showInitialLoading ? (
                <div className="mcp-empty mcp-loading-state">
                  <RefreshCw size={15} className="mcp-spin" />
                  {ui('loading')}
                </div>
              ) : tab === 'plugins' ? (
                pluginLoadError && pluginItems.length === 0 ? null
                  : <DirectoryBrowse items={pluginItems} search={search} kind="plugins" emptyLabel={t("noPluginsFound")} />
              ) : tab === 'installed' ? (
                installedRows.length === 0 ? (
                  <div className="mcp-empty">
                    {t("noServersInstalled")}
                    <div>
                      {t("serversInPluginsHint")}{' '}
                      <button type="button" className="mcp-btn mcp-btn-sm" onClick={() => setTab('plugins')}>
                        {t("browsePlugins")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <DirectorySection title={t("yourServers")}>
                    {installedRows.map((row) => (
                      <DirectoryRow
                        key={row.key}
                        icon={row.icon ? <ServerIcon entry={row.icon} /> : <div className="mcp-icon mcp-icon-fallback">{row.label.slice(0, 1).toUpperCase()}</div>}
                        title={row.label}
                        description={row.subtitle}
                        meta={row.chips.filter((c) => c !== STATUS_LABEL[row.server.status]).join(' · ')}
                        statusClass={`mcp-status-${row.server.status}`}
                        statusLabel={STATUS_LABEL[row.server.status]}
                        onClick={row.onClick}
                      />
                    ))}
                  </DirectorySection>
                )
              ) : (
                <DirectoryBrowse items={connectorItems} search={search} kind="connectors" emptyLabel={t("noConnectorsFound")} />
              )}
            </div>
            </>
            )}
          </>
        )}

        {confirmPlugin && (
          <div className="mcp-confirm">
            <div className="mcp-confirm-text">
              <strong>{confirmPlugin.name}</strong> is provided by plugin <code>{confirmPlugin.pluginId}</code>.{' '}
              {confirmPlugin.disabled ? 'Re-enable it, or uninstall it entirely?' : 'Disable it (reversible) or uninstall it entirely?'}{' '}
              Takes effect next session.
            </div>
            <div className="mcp-confirm-actions">
              <button type="button" className="mcp-btn" onClick={() => setConfirmPlugin(null)} disabled={busy}>
                {ui('cancel')}
              </button>
              {confirmPlugin.disabled ? (
                <button type="button" className="mcp-btn mcp-btn-primary" onClick={() => managePluginNow(confirmPlugin.pluginId, 'enable')} disabled={busy}>
                  {ui('enable')}
                </button>
              ) : (
                <button type="button" className="mcp-btn" onClick={() => managePluginNow(confirmPlugin.pluginId, 'disable')} disabled={busy}>
                  {ui('disable')}
                </button>
              )}
              <button type="button" className="mcp-btn mcp-btn-danger" onClick={() => managePluginNow(confirmPlugin.pluginId, 'uninstall')} disabled={busy}>
                {busy ? ui('working') : ui('uninstall')}
              </button>
            </div>
          </div>
        )}
          </main>
        </div>
      </div>
    </AppOverlay>
  );
}

function ServerIcon({ entry }: { entry: Pick<DirectoryEntry, 'iconUrl' | 'fallbackIconUrl' | 'name'> }) {
  // Tries the directory icon, then the author's favicon, then a letter tile.
  const sources = [entry.iconUrl, entry.fallbackIconUrl].filter((u): u is string => !!u);
  const [failedCount, setFailedCount] = useState(0);
  const src = sources[failedCount];
  if (src) {
    return <img className="mcp-icon" src={src} alt="" onError={() => setFailedCount((n) => n + 1)} />;
  }
  return <div className="mcp-icon mcp-icon-fallback">{entry.name.slice(0, 1).toUpperCase()}</div>;
}

function PluginIcon({ plugin }: { plugin: PluginEntry }) {
  const [failed, setFailed] = useState(false);
  if (plugin.logoUrl && !failed) {
    return <img className="mcp-icon" src={plugin.logoUrl} alt="" onError={() => setFailed(true)} />;
  }
  return <div className="mcp-icon mcp-icon-fallback">{(plugin.displayName || plugin.name).slice(0, 1).toUpperCase()}</div>;
}

function DirectoryDetail({
  entry,
  installedServer,
  desktopExtension,
  desktopAvailable,
  busy,
  onBack,
  onConnect,
  onDisconnect,
  onSignIn,
  onConnectBrokered,
  onConnectDesktop,
  onOpenExternal,
}: {
  entry: DirectoryEntry;
  installedServer: McpServer | null;
  desktopExtension: DesktopExtension | null;
  desktopAvailable: boolean;
  busy: boolean;
  onBack: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onSignIn: () => void;
  onConnectBrokered: () => void;
  onConnectDesktop: () => void;
  /** An external page (claude.ai, Claude Desktop) opens beside Cortex: the manager steps aside. */
  onOpenExternal: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('mcpManager');
  // Local (stdio) directory entries have no CLI-installable command (their code
  // lives inside a Desktop Extension bundle). Instead of a manual command form,
  // hand off to Claude Desktop's native installer and reflect its status here.
  const isLocalManual = entry.kind === 'local' && !entry.installName;
  return (
    <div className="mcp-detail">
      <button type="button" className="mcp-back" onClick={onBack}>
        <ChevronLeft size={16} /> {ui('back')}
      </button>
      <div className="mcp-detail-head">
        <ServerIcon entry={entry} />
        <div className="mcp-detail-titles">
          <div className="mcp-detail-name">{entry.name}</div>
          <div className="mcp-detail-oneliner">{entry.oneLiner}</div>
        </div>
        {installedServer ? (
          <div className="mcp-detail-actions">
            {installedServer.status === 'needs_auth' && (
              <button type="button" className="mcp-btn mcp-btn-primary" onClick={onSignIn} disabled={busy}>
                {busy ? ui('working') : ui('signIn')}
              </button>
            )}
            {installedServer.managedBy === 'claude.ai' ? (
              <a className="mcp-btn" href={entry.directoryUrl || 'https://claude.ai/directory'} target="_blank" rel="noreferrer" onClick={onOpenExternal}>
                {ui('manageOnClaudeAi')} <ExternalLink size={13} />
              </a>
            ) : (
              <button type="button" className="mcp-btn mcp-btn-danger" onClick={onDisconnect} disabled={busy}>
                {busy ? ui('working') : ui('disconnect')}
              </button>
            )}
          </div>
        ) : isLocalManual ? (
          desktopExtension ? (
            <a
              className="mcp-btn"
              href={entry.directoryUrl || 'https://claude.ai/directory'}
              target="_blank"
              rel="noreferrer"
              onClick={onOpenExternal}
            >
              {ui('manageInClaudeDesktop')} <ExternalLink size={13} />
            </a>
          ) : (
            <button type="button" className="mcp-btn mcp-btn-primary" onClick={onConnectDesktop} disabled={busy}>
              {busy ? ui('waiting') : ui('getInClaudeDesktop')} <ExternalLink size={13} />
            </button>
          )
        ) : entry.brokered ? (
          <button type="button" className="mcp-btn mcp-btn-primary" onClick={onConnectBrokered} disabled={busy}>
            {busy ? ui('waiting') : ui('connectOnClaudeAi')} <ExternalLink size={13} />
          </button>
        ) : (
          <button type="button" className="mcp-btn mcp-btn-primary" onClick={onConnect} disabled={busy}>
            {busy ? ui('connecting') : ui('connect')}
          </button>
        )}
      </div>

      {installedServer && (
        <div className="mcp-detail-status">
          <span className={`mcp-status mcp-status-${installedServer.status}`} /> {STATUS_LABEL[installedServer.status]}
        </div>
      )}

      {isLocalManual && desktopExtension && (
        <div className="mcp-detail-status">
          <span className="mcp-status mcp-status-connected" /> Installed in Claude Desktop
          {desktopExtension.version && <span className="mcp-chip" style={{ marginLeft: 8 }}>v{desktopExtension.version}</span>}
        </div>
      )}

      {entry.description && <p className="mcp-detail-desc">{entry.description}</p>}

      <div className="mcp-detail-meta">
        {entry.authorName && <span>By {entry.authorName}</span>}
        {entry.authRequired && <span>{t("requiresSignIn")}</span>}
        {entry.kind === 'local' && <span>{t("localStdio")}</span>}
        {entry.directoryUrl && (
          <a href={entry.directoryUrl} target="_blank" rel="noreferrer" className="mcp-detail-link">
            {ui('directoryPage')} <ExternalLink size={12} />
          </a>
        )}
      </div>

      {isLocalManual && !desktopExtension && (
        <div className="mcp-notice">
          {desktopAvailable
            ? 'This is a local extension. “Get in Claude Desktop” opens Claude Desktop — install it there from Extensions, and this page updates automatically once it’s installed.'
            : 'This is a local extension installed through Claude Desktop. Install Claude Desktop from claude.com/download, then come back to add it.'}
        </div>
      )}

      {entry.localPreset === 'filesystem' && !installedServer && (
        <div className="mcp-notice">
          Connecting Filesystem gives Claude access to this workspace directory.
        </div>
      )}

      {entry.brokered && !installedServer && (
        <div className="mcp-notice">
          This connector signs in through claude.ai and can’t be authorized by the local CLI. Connect it in your
          claude.ai account — it then appears here automatically.
        </div>
      )}

      {installedServer?.managedBy === 'claude.ai' && (
        <div className="mcp-notice">
          This connector is synced from your claude.ai account. Manage or remove it in claude.ai, not from local MCP config.
        </div>
      )}

      {entry.toolNames.length > 0 && (
        <div className="mcp-detail-section">
          <div className="mcp-detail-section-title">Tools ({entry.toolNames.length})</div>
          <div className="mcp-chips">
            {entry.toolNames.map((t) => (
              <span key={t} className="mcp-chip">{t}</span>
            ))}
          </div>
        </div>
      )}

      {entry.categories.length > 0 && (
        <div className="mcp-detail-section">
          <div className="mcp-detail-section-title">{t("categories")}</div>
          <div className="mcp-chips">
            {entry.categories.map((c) => (
              <span key={c} className="mcp-chip">{c}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function InstalledDetail({
  server,
  busy,
  onBack,
  onDisconnect,
  onManagePlugin,
}: {
  server: McpServer;
  busy: boolean;
  onBack: () => void;
  onDisconnect: () => void;
  onManagePlugin: (disabled: boolean) => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('mcpManager');
  return (
    <div className="mcp-detail">
      <button type="button" className="mcp-back" onClick={onBack}>
        <ChevronLeft size={16} /> {ui('back')}
      </button>
      <div className="mcp-detail-head">
        <div className="mcp-icon mcp-icon-fallback">{server.name.slice(0, 1).toUpperCase()}</div>
        <div className="mcp-detail-titles">
          <div className="mcp-detail-name">{server.name}</div>
          <div className="mcp-detail-oneliner">{server.url || server.command || ''}</div>
        </div>
        {server.removable ? (
          <button type="button" className="mcp-btn mcp-btn-danger" onClick={onDisconnect} disabled={busy}>
            {busy ? ui('working') : ui('disconnect')}
          </button>
        ) : server.pluginId ? (
          <button type="button" className="mcp-btn" onClick={() => onManagePlugin(server.status === 'disabled')} disabled={busy}>
            {ui('managePlugin')}
          </button>
        ) : server.managedBy === 'claude.ai' ? (
          <span className="mcp-plugin-tag" title={t("syncedTooltip")}>{t("claudeAiChip")}</span>
        ) : null}
      </div>
      <div className="mcp-detail-status">
        <span className={`mcp-status mcp-status-${server.status}`} /> {STATUS_LABEL[server.status]}
        <span className="mcp-chip" style={{ marginLeft: 8 }}>{server.transport}</span>
      </div>
      {server.pluginId && <div className="mcp-detail-meta"><span>Provided by plugin {server.pluginId}</span></div>}
      {server.managedBy === 'claude.ai' && (
        <div className="mcp-notice">
          This connector is synced from your claude.ai account — manage or remove it in claude.ai settings, not here.
        </div>
      )}
    </div>
  );
}

function PluginDetail({
  plugin,
  provider,
  busy,
  onBack,
  onInstall,
  onSignIn,
  onEnable,
  onDisable,
  onUninstall,
}: {
  plugin: PluginEntry;
  provider: McpToolingProvider;
  busy: boolean;
  onBack: () => void;
  onInstall: () => void;
  onSignIn: () => void;
  onEnable: () => void;
  onDisable: () => void;
  onUninstall: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('mcpManager');
  return (
    <div className="mcp-detail">
      <button type="button" className="mcp-back" onClick={onBack}>
        <ChevronLeft size={16} /> {ui('back')}
      </button>
      <div className="mcp-detail-head">
        <PluginIcon plugin={plugin} />
        <div className="mcp-detail-titles">
          <div className="mcp-detail-name">{plugin.displayName || plugin.name}</div>
          <div className="mcp-detail-oneliner">{plugin.displayName ? `${plugin.id} · ${plugin.developerName || plugin.marketplace}` : plugin.id}</div>
        </div>
        <div className="mcp-detail-actions">
          {!plugin.installed ? (
            <button type="button" className="mcp-btn mcp-btn-primary" onClick={onInstall} disabled={busy}>
              {busy ? ui('connecting') : plugin.authPolicy === 'ON_INSTALL' && plugin.appUrl ? ui('connect') : ui('install')}
            </button>
          ) : provider === 'claude' ? (
            <>
              {plugin.enabled ? (
                <button type="button" className="mcp-btn" onClick={onDisable} disabled={busy}>
                  {ui('disable')}
                </button>
              ) : (
                <button type="button" className="mcp-btn mcp-btn-primary" onClick={onEnable} disabled={busy}>
                  {ui('enable')}
                </button>
              )}
              <button type="button" className="mcp-btn mcp-btn-danger" onClick={onUninstall} disabled={busy}>
                {busy ? ui('working') : ui('uninstall')}
              </button>
            </>
          ) : (
            <>
              {pluginNeedsAuth(plugin) && plugin.appUrl && (
                <button type="button" className="mcp-btn mcp-btn-primary" onClick={onSignIn} disabled={busy}>
                  {ui('connect')}
                </button>
              )}
              <button type="button" className="mcp-btn mcp-btn-danger" onClick={onUninstall} disabled={busy}>
                {busy ? ui('removing') : ui('remove')}
              </button>
            </>
          )}
        </div>
      </div>
      <div className="mcp-detail-status">
        <span className={`mcp-status mcp-status-${pluginStatusKind(plugin)}`} />
        {pluginStatusLabel(plugin)}
        <span className="mcp-chip" style={{ marginLeft: 8 }}>{plugin.marketplace}</span>
        {plugin.version && <span className="mcp-chip">v{plugin.version}</span>}
      </div>
      {(plugin.longDescription || plugin.description) && <p className="mcp-detail-desc">{plugin.longDescription || plugin.description}</p>}
      {(plugin.installPolicy || plugin.authPolicy) && (
        <div className="mcp-policy-grid" aria-label={t("pluginPolicies")}>
          {plugin.installPolicy && (
            <div className={`mcp-policy-card mcp-policy-card-${installPolicyTone(plugin.installPolicy)}`}>
              <div className="mcp-policy-icon"><PackageCheck size={15} /></div>
              <div className="mcp-policy-body">
                <div className="mcp-policy-label">{t("installPolicy")}</div>
                <div className="mcp-policy-value">{humanizePolicy(plugin.installPolicy)}</div>
                <div className="mcp-policy-note">
                  {plugin.installPolicy.toUpperCase() === 'AVAILABLE' ? 'Can be added from this directory.' : 'Managed by the plugin registry.'}
                </div>
              </div>
            </div>
          )}
          {plugin.authPolicy && (
            <div className={`mcp-policy-card mcp-policy-card-${authPolicyTone(plugin)}`}>
              <div className="mcp-policy-icon"><KeyRound size={15} /></div>
              <div className="mcp-policy-body">
                <div className="mcp-policy-label">{t("authStatus")}</div>
                <div className="mcp-policy-value">
                  {provider === 'meta' && plugin.authPolicy === 'ON_INSTALL' && !!plugin.appUrl
                    ? 'Sign-in unavailable here'
                    : pluginAuthCheckFailed(plugin)
                    ? ui('couldNotVerify')
                    : pluginNeedsAuth(plugin)
                      ? 'Sign-in required'
                      : plugin.appConnected === true
                        ? ui('connected')
                        : humanizePolicy(plugin.authPolicy)}
                </div>
                <div className="mcp-policy-note">
                  {provider === 'meta' && plugin.authPolicy === 'ON_INSTALL' && !!plugin.appUrl
                    ? 'This plugin needs an additional sign-in that Cortex cannot manage for Meta yet.'
                    : pluginAuthCheckFailed(plugin)
                    ? 'ChatGPT connection status is temporarily unavailable.'
                    : pluginNeedsAuth(plugin)
                      ? 'Connect in ChatGPT before use.'
                      : 'No additional sign-in needed now.'}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
      {provider === 'codex' && pluginNeedsAuth(plugin) && (
        <div className="mcp-notice">
          {ui('connect')} {plugin.displayName || plugin.name} in ChatGPT. This status refreshes from ChatGPT's installed apps list.
        </div>
      )}
      {provider === 'codex' && pluginAuthCheckFailed(plugin) && (
        <div className="mcp-notice">
          Could not check ChatGPT's installed apps{plugin.appConnectionError ? `: ${plugin.appConnectionError}` : '.'}
        </div>
      )}
      {provider === 'meta' && plugin.authPolicy === 'ON_INSTALL' && !!plugin.appUrl && (
        <div className="mcp-notice">
          This plugin needs an additional sign-in. Cortex cannot complete that sign-in for Meta yet.
        </div>
      )}
      {(provider === 'codex' || provider === 'meta') && plugin.installed && !pluginNeedsAuth(plugin) && !pluginAuthCheckFailed(plugin) && (
        <div className="mcp-notice">
          Plugin changes apply to new {provider === 'meta' ? 'Meta' : 'Codex'} sessions. Existing sessions keep the tools they already loaded.
        </div>
      )}
    </div>
  );
}

// Manual add form for a stdio/http server not in the directory. Submits to
// POST /api/mcp and returns the refreshed installed list.
function AddServerForm({
  provider,
  onCancel,
  onAdded,
  onError,
}: {
  provider: McpToolingProvider;
  onCancel: () => void;
  onAdded: (servers: McpServer[]) => void;
  onError: (message: string | null) => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('mcpManager');
  const [name, setName] = useState('');
  const [transport, setTransport] = useState<McpTransport>('stdio');
  const [command, setCommand] = useState('');
  const [url, setUrl] = useState('');
  const [envText, setEnvText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    onError(null);
    const [cmd, ...args] = command.trim().split(/\s+/).filter(Boolean);
    const env: Record<string, string> = {};
    for (const line of envText.split('\n')) {
      const eq = line.indexOf('=');
      if (eq > 0) env[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
    }
    const body = {
      name: name.trim(),
      transport,
      command: transport === 'stdio' ? cmd : undefined,
      args: transport === 'stdio' ? args : undefined,
      url: transport === 'stdio' ? undefined : url.trim(),
      env: Object.keys(env).length ? env : undefined,
    };
    setSubmitting(true);
    try {
      const res = await observedFetch(`/api/mcp?provider=${provider}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      onAdded(Array.isArray(data.servers) ? data.servers : []);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Could not add server');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mcp-form">
      <button type="button" className="mcp-back" onClick={onCancel}>
        <ChevronLeft size={16} /> {ui('back')}
      </button>
      <label className="mcp-field">
        <span>{t("nameLabel")}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("namePlaceholder")} spellCheck={false} />
      </label>
      <label className="mcp-field">
        <span>{t("transportLabel")}</span>
        <select value={transport} onChange={(e) => setTransport(e.target.value as McpTransport)}>
          <option value="stdio">{t("stdioLabel")}</option>
          <option value="http">{t("httpLabel")}</option>
        </select>
      </label>
      {transport === 'stdio' ? (
        <>
          <label className="mcp-field">
            <span>{t("commandLabel")}</span>
            <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder={t("commandPlaceholder")} spellCheck={false} />
          </label>
          <label className="mcp-field">
            <span>{t("envLabel")}</span>
            <textarea value={envText} onChange={(e) => setEnvText(e.target.value)} rows={2} placeholder={t("envPlaceholder")} spellCheck={false} />
          </label>
        </>
      ) : (
        <label className="mcp-field">
          <span>{t("urlLabel")}</span>
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t("urlPlaceholder")} spellCheck={false} />
        </label>
      )}
      <div className="mcp-form-actions">
        <button type="button" className="mcp-btn" onClick={onCancel} disabled={submitting}>
          {ui('cancel')}
        </button>
        <button type="button" className="mcp-btn mcp-btn-primary" onClick={submit} disabled={submitting || !name.trim()}>
          {submitting ? ui('adding') : ui('add')}
        </button>
      </div>
    </div>
  );
}
