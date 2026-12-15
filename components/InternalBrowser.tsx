'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, CSSProperties, MouseEvent, PointerEvent as ReactPointerEvent, ReactNode, WheelEvent } from 'react';
import { useBrowserErrorState } from './internal-browser/useBrowserErrorState';
import { browserResponseError } from '@/lib/self-debug/browser-error';
import FeatureErrorBlock from './error-recovery/FeatureErrorBlock';
import { featureFetch, clearFeatureReference } from '@/lib/self-debug/feature-client';
import ActionRecordingCard from './internal-browser/ActionRecordingCard';
import BrowserActionsPanel from './internal-browser/BrowserActionsPanel';
import { browserActionRecordings, clipped, formatShortDateTime } from './internal-browser/browser-recordings';
import { useNativeViewOcclusion } from './NativeViewOcclusion';
import {
  ArrowLeft,
  ArrowRight,
  Bug,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleDot,
  Clock,
  DatabaseZap,
  FileCode2,
  Focus,
  Globe,
  Info,
  Inspect,
  Layers,
  MousePointer2,
  MousePointerClick,
  Network,
  Puzzle,
  RefreshCw,
  RotateCwSquare,
  Square,
  SquareArrowOutUpRight,
  Terminal,
  TriangleAlert,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { clipViewRectToRect, clipViewRectToViewport } from '../lib/internal-browser-view-bounds';

type BrowserMode = 'inspect' | 'click';
type BrowserPanel = 'context' | 'actions' | 'network' | 'console' | 'history' | 'extensions';
type BrowserDeviceKey = typeof DEVICE_PRESETS[number]['key'];

interface BrowserKeyLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  defaultPrevented?: boolean;
  preventDefault: () => void;
}

export interface BrowserElementContext {
  kind?: 'element';
  id: string;
  createdAt: string;
  url: string;
  title: string;
  selector: string;
  tagName: string;
  text: string;
  attributes: Record<string, string>;
  rect: { x: number; y: number; width: number; height: number };
  click: { x: number; y: number };
  snippet: string;
}

export interface BrowserActionRecordingContext {
  kind: 'action-recording';
  id: string;
  createdAt: string;
  savedAt?: string;
  startedAt: string;
  stoppedAt: string;
  durationMs?: number;
  start?: BrowserRecordedPage;
  end?: BrowserRecordedPage;
  device?: BrowserRecordedDevice;
  actionCount: number;
  summary: string;
  actions: BrowserRecordedAction[];
}

export interface BrowserRecordedPage {
  id?: string;
  url: string;
  title: string;
}

export interface BrowserRecordedDevice {
  key?: string;
  label?: string;
  width?: number;
  height?: number;
  rotated?: boolean;
  responsive?: boolean;
}

interface BrowserExtensionInfo {
  id: string;
  extensionId?: string;
  name: string;
  version: string;
  description?: string;
  chromeWebStoreId?: string;
  sourceUrl?: string;
  packageHashSha256?: string;
  source?: string;
  compatibility?: {
    status: 'supported' | 'partial' | 'blocked';
    warnings: string[];
  };
  permissions?: string[];
  hostPermissions?: string[];
  installWarnings?: string[];
  enabled: boolean;
  loaded: boolean;
  path: string;
}

interface BrowserExtensionIconRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface BrowserExtensionRuntimeInfo {
  folderId: string;
  electronId?: string;
  enabled: boolean;
  name: string;
  version: string;
  popupUrl?: string;
  optionsUrl?: string;
  iconUrl?: string;
  hasAction: boolean;
  openInTab?: boolean;
  badgeText?: string;
  badgeColor?: string;
  badgeIcon?: string;
}

export type BrowserRecordedAction =
  | {
      type: 'click';
      timestamp: string;
      page?: BrowserRecordedPage;
      viewport?: { width: number; height: number };
      point?: { x: number; y: number };
      element?: Pick<BrowserElementContext, 'selector' | 'tagName' | 'text' | 'attributes' | 'rect' | 'snippet'>;
    }
  | {
      type: 'scroll';
      timestamp: string;
      page?: BrowserRecordedPage;
      viewport?: { width: number; height: number };
      point?: { x: number; y: number };
      deltaX: number;
      deltaY: number;
      scroll?: { x: number; y: number };
    }
  | {
      type: 'viewport';
      timestamp: string;
      reason?: string;
      page?: BrowserRecordedPage;
      viewport?: { width: number; height: number };
      device?: BrowserRecordedDevice;
    }
  | {
      type: 'navigation';
      timestamp: string;
      reason?: string;
      page?: BrowserRecordedPage;
      viewport?: { width: number; height: number };
    };

export type BrowserContextItem = BrowserElementContext | BrowserActionRecordingContext;

export interface BrowserActionRecordingStatus {
  active: boolean;
  id?: string;
  startedAt?: string;
  actionCount: number;
  device?: BrowserRecordedDevice;
}

export type BrowserPasskeyStatus =
  | { state: 'configured'; mode: 'platform'; qualification: 'unverified' }
  | { state: 'unavailable'; reason: 'unsupported_platform' | 'unsupported_runtime' | 'unpackaged' | 'api_unavailable' | 'configuration_failed' };

export interface BrowserWhopPurchaseRestore {
  id: string;
  pageId: string;
  phase: 'checking-session' | 'waiting-for-login' | 'opening-license' | 'license-ready' | 'cancelled' | 'failed';
  error?: string;
}

export interface BrowserSnapshot {
  whopPurchaseRestore?: BrowserWhopPurchaseRestore | null;
  passkeys?: BrowserPasskeyStatus;
  running: boolean;
  version: number;
  url: string;
  title: string;
  workspaceOwner?: string;
  viewport: { width: number; height: number };
  screenshot?: string;
  contextItems: BrowserContextItem[];
  savedActionRecordings?: BrowserActionRecordingContext[];
  selected?: BrowserElementContext | null;
  recording?: BrowserActionRecordingStatus;
  diagnostics?: {
    networkEvents: number;
    consoleEvents: number;
  };
  error?: string;
  activePageId?: string;
  federatedPopupLifecycle?: {
    lastCreatedAt: number;
    lastClosedAt: number;
    lastFailureAt: number;
    lastFailureReason?: string;
  };
  pages?: BrowserPageSummary[];
  popups?: BrowserPageSummary[];
}

export interface BrowserPageSummary {
  epoch?: number;
  id: string;
  url: string;
  title: string;
  active: boolean;
  /** Session workbench owner. Browser cookies/profile remain shared. */
  workspaceOwner?: string;
  popup?: boolean;
  rendererGone?: boolean;
  federatedSignIn?: boolean;
  visuallyBlank?: boolean;
}

interface NetworkEventEntry {
  id: string;
  requestId?: string;
  sequence: number;
  timestamp: string;
  pageId?: string;
  pageUrl?: string;
  type: 'request' | 'response' | 'failed';
  method?: string;
  url?: string;
  resourceType?: string;
  navigation?: boolean;
  status?: number;
  statusText?: string;
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  postDataPreview?: string;
  responseBodyPreview?: string;
  failureText?: string;
  durationMs?: number;
}

interface NetworkRequestRow {
  requestId: string;
  sequence: number;
  timestamp: string;
  method: string;
  url: string;
  resourceType: string;
  status?: number;
  statusText?: string;
  failed: boolean;
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  postDataPreview?: string;
  responseBodyPreview?: string;
  failureText?: string;
  durationMs?: number;
}

interface ConsoleEventEntry {
  id: string;
  sequence: number;
  timestamp: string;
  pageId?: string;
  pageUrl?: string;
  type: string;
  text: string;
  location?: { url?: string; lineNumber?: number; columnNumber?: number };
}

type NetworkStatusBucket = '' | '2xx' | '3xx' | '4xx' | '5xx' | 'failed';
type ConsoleLevelFilter = '' | 'log' | 'info' | 'warning' | 'error';

interface HistoryEntry {
  id: string;
  url: string;
  title: string;
  visitedAt: string;
}

interface TopSite {
  origin: string;
  /** The most recent page visited on this origin; older payloads omit it. */
  url?: string;
  title: string;
  visitCount: number;
  lastVisitedAt: string;
}

interface HistorySuggestion {
  url: string;
  title: string;
}

const DEFAULT_URL = 'https://example.com';
const MINI_APP_CLI_SDK_DOCS_ROUTE = '/api/miniapp-cli-sdk/docs';
const BROWSER_TOOLS_SIZE_STORAGE_KEY = 'cortex.browser-tools-size';
const BROWSER_DEVICE_STORAGE_KEY = 'cortex.browser-device';
const BROWSER_DEVICE_ROTATED_STORAGE_KEY = 'cortex.browser-device-rotated';
const BROWSER_TOOLS_DEFAULT_SIZE = 250;
const BROWSER_TOOLS_MIN_SIZE = 54;
const BROWSER_TOOLS_MAX_SIZE = 720;
const BROWSER_PREVIEW_MIN_SIZE = 170;
const DEVICE_PRESETS = [
  { key: 'responsive', label: 'Responsive', width: null, height: null },
  { key: 'iphone15', label: 'iPhone 15', width: 393, height: 852 },
  { key: 'pixel8', label: 'Pixel 8', width: 412, height: 915 },
  { key: 'ipad', label: 'iPad', width: 768, height: 1024 },
  { key: 'ipadpro', label: 'iPad Pro', width: 834, height: 1194 },
  { key: 'laptop', label: 'Laptop', width: 1366, height: 768 },
  { key: 'desktop', label: 'Desktop', width: 1440, height: 900 },
] as const;

function summarizeUnexpectedBrowserResponseBody(text: string): string | null {
  const collapsed = text
    .replace(/<!doctype[^>]*>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const preview = collapsed || text.replace(/\s+/g, ' ').trim();
  if (!preview) return null;
  return preview.length > 180 ? `${preview.slice(0, 177)}...` : preview;
}

async function readInternalBrowserResponse<T>(res: Response, failureMessage: string): Promise<T> {
  const text = await res.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    const contentType = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || 'unknown';
    const looksHtml = contentType === 'text/html' || /^<!doctype html>|^<html[\s>]/i.test(text.trim());
    const preview = summarizeUnexpectedBrowserResponseBody(text);
    throw browserResponseError(res,
      `${failureMessage} The internal browser API returned ${looksHtml ? 'HTML' : 'non-JSON'} instead of JSON (HTTP ${res.status || 0}).`
      + (preview ? ` Response preview: ${preview}` : ''),
    );
  }
}

function loadStoredNumber(key: string, fallback: number): number {
  if (typeof window === 'undefined') return fallback;
  const value = Number(window.localStorage.getItem(key));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function loadStoredDeviceKey(): BrowserDeviceKey {
  if (typeof window === 'undefined') return 'responsive';
  const value = window.localStorage.getItem(BROWSER_DEVICE_STORAGE_KEY);
  return DEVICE_PRESETS.some((preset) => preset.key === value)
    ? value as BrowserDeviceKey
    : 'responsive';
}

function loadStoredBoolean(key: string, fallback: boolean): boolean {
  if (typeof window === 'undefined') return fallback;
  const value = window.localStorage.getItem(key);
  if (value === 'true') return true;
  if (value === 'false') return false;
  return fallback;
}

function saveStoredString(key: string, value: string) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Keep controls usable even if storage is unavailable.
  }
}

function saveStoredBoolean(key: string, value: boolean) {
  saveStoredString(key, String(value));
}

function saveStoredNumber(key: string, value: number) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // Resizing remains usable even if storage is unavailable.
  }
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function ownedBrowserBody(body: Record<string, unknown>, workspaceOwner?: string): string {
  return JSON.stringify(workspaceOwner ? { ...body, workspaceOwner } : body);
}

export default function InternalBrowser({
  onSnapshotChange,
  obscureNativeView = false,
  workspaceOwner,
  homeWorkbenchMenu,
}: {
  onSnapshotChange?: (snapshot: BrowserSnapshot) => void;
  obscureNativeView?: boolean;
  workspaceOwner?: string;
  homeWorkbenchMenu?: ReactNode;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('browser');

  const [snapshot, setSnapshot] = useState<BrowserSnapshot | null>(null);
  const showHomePage = !snapshot?.running || !snapshot?.url;
  const [address, setAddress] = useState(DEFAULT_URL);
  const [mode, setMode] = useState<BrowserMode>('click');
  const [addToContext, setAddToContext] = useState(true);
  const [panel, setPanel] = useState<BrowserPanel>('context');
  const [extensions, setExtensions] = useState<BrowserExtensionInfo[]>([]);
  const [extensionRuntime, setExtensionRuntime] = useState<BrowserExtensionRuntimeInfo[]>([]);
  const [extensionsLoading, setExtensionsLoading] = useState(false);
  const [addExtensionMenuOpen, setAddExtensionMenuOpen] = useState(false);
  const [cwsInputOpen, setCwsInputOpen] = useState(false);
  const [cwsInputValue, setCwsInputValue] = useState('');
  const addExtensionMenuRef = useRef<HTMLDivElement | null>(null);
  const [diagnosticText, setDiagnosticText] = useState('');
  const [diagnosticLoading, setDiagnosticLoading] = useState(false);
  const [networkEntries, setNetworkEntries] = useState<NetworkEventEntry[]>([]);
  const [consoleEntries, setConsoleEntries] = useState<ConsoleEventEntry[]>([]);
  const [networkMethodFilter, setNetworkMethodFilter] = useState('');
  const [networkResourceFilter, setNetworkResourceFilter] = useState('');
  const [networkStatusBucket, setNetworkStatusBucket] = useState<NetworkStatusBucket>('');
  const [networkSearch, setNetworkSearch] = useState('');
  const [consoleLevelFilter, setConsoleLevelFilter] = useState<ConsoleLevelFilter>('');
  const [consoleSearch, setConsoleSearch] = useState('');
  const consoleListRef = useRef<HTMLDivElement | null>(null);
  const [consoleAtBottom, setConsoleAtBottom] = useState(true);
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([]);
  const [historySearch, setHistorySearch] = useState('');
  const [topSites, setTopSites] = useState<TopSite[]>([]);
  const [miniAppCliSdkDocsUrl, setMiniAppCliSdkDocsUrl] = useState('');
  const [addressSuggestions, setAddressSuggestions] = useState<HistorySuggestion[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const addressFormRef = useRef<HTMLFormElement | null>(null);
  // The native WebContentsView is not part of the renderer's paint order — it
  // sits above the DOM, so an HTML popover opened over the page is covered by
  // it. Every modal in the app already routes through AppOverlay for exactly
  // this; the browser's own popovers never did, which is why the address
  // suggestions were half-hidden behind the page. Claiming occlusion hides the
  // native view and swaps in the still preview while a popover is open.
  useNativeViewOcclusion(suggestionsOpen || addExtensionMenuOpen);
  const [nativeAvailable, setNativeAvailable] = useState(false);
  const [extensionsAvailable, setExtensionsAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const { error, setError, diagnosticReference, errorSequence } = useBrowserErrorState();
  const [deviceKey, setDeviceKey] = useState<BrowserDeviceKey>(loadStoredDeviceKey);
  const [deviceRotated, setDeviceRotated] = useState(() =>
    loadStoredBoolean(BROWSER_DEVICE_ROTATED_STORAGE_KEY, false),
  );
  const [replayingRecordingId, setReplayingRecordingId] = useState<string | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [toolsSize, setToolsSize] = useState(() =>
    loadStoredNumber(BROWSER_TOOLS_SIZE_STORAGE_KEY, BROWSER_TOOLS_DEFAULT_SIZE),
  );
  const frameRef = useRef<HTMLDivElement>(null);
  const nativeHostRef = useRef<HTMLDivElement>(null);
  const previewPanelRef = useRef<HTMLDivElement>(null);
  const browserContentRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const addressInputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(false);
  const snapshotRef = useRef<BrowserSnapshot | null>(null);
  const fullRefreshInFlightRef = useRef(false);
  const castRefreshInFlightRef = useRef(false);
  const commandRef = useRef<Promise<void>>(Promise.resolve());
  const keyboardArmedRef = useRef(false);
  const lastFrameClickRef = useRef<{ x: number; y: number } | null>(null);
  const pendingClickTimerRef = useRef<number | null>(null);
  const keyboardRefreshTimerRef = useRef<number | null>(null);
  const pendingTypeRef = useRef('');
  const typeFlushTimerRef = useRef<number | null>(null);
  const pendingScrollRef = useRef<{ deltaX: number; deltaY: number; x: number; y: number } | null>(null);
  const scrollFlushTimerRef = useRef<number | null>(null);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    setNativeAvailable(!!window.claudeSessions?.internalBrowser?.setBounds);
    setExtensionsAvailable(!!window.claudeSessions?.internalBrowser?.listExtensions);
    setMiniAppCliSdkDocsUrl(new URL(MINI_APP_CLI_SDK_DOCS_ROUTE, window.location.origin).toString());
  }, []);

  useEffect(() => {
    if (document.activeElement === addressInputRef.current) return;
    if (snapshot?.url) setAddress(snapshot.url);
    // A new tab has no URL yet. Keeping the previous tab's address made Go
    // reload that page into the new tab.
    else if (snapshot?.running) setAddress('');
  }, [snapshot?.url, snapshot?.running]);

  const applySnapshot = useCallback((data: BrowserSnapshot) => {
    const previous = snapshotRef.current;
    const next = data.screenshot || !data.running
      ? data
      : { ...data, screenshot: previous?.screenshot };
    snapshotRef.current = next;
    setSnapshot(next);
    onSnapshotChange?.(next);
  }, [onSnapshotChange]);

  const refresh = useCallback(async (options: { silent?: boolean; screenshot?: boolean } = {}) => {
    const includeScreenshot = options.screenshot === true || (!nativeAvailable && options.screenshot !== false);
    if (!options.silent) setError(null);
    try {
      const previous = snapshotRef.current;
      const res = await fetch(
        includeScreenshot ? '/api/internal-browser?screenshot=1' : '/api/internal-browser?screenshot=0',
        workspaceOwner ? { headers: { 'x-cortex-workspace-owner': workspaceOwner } } : undefined,
      );
      const data = await readInternalBrowserResponse<BrowserSnapshot>(res, t('errorLoadBrowser'));
      if (!res.ok || data.error) throw browserResponseError(res, data.error || t('errorLoadBrowser'));
      if (!mountedRef.current) return;
      applySnapshot(data);
      const changed = previous && (
        previous.version !== data.version ||
        previous.activePageId !== data.activePageId ||
        previous.url !== data.url ||
        previous.title !== data.title
      );
      if (!includeScreenshot && data.running && changed && !fullRefreshInFlightRef.current) {
        fullRefreshInFlightRef.current = true;
        refresh({ silent: true }).finally(() => {
          fullRefreshInFlightRef.current = false;
        });
      }
    } catch (err) {
      if (!options.silent && mountedRef.current) {
        setError(err instanceof Error ? err : t('errorLoadBrowser'));
      }
    }
  }, [applySnapshot, nativeAvailable, workspaceOwner]);

  const scheduleFullRefresh = useCallback((delay = 180) => {
    if (keyboardRefreshTimerRef.current !== null) {
      window.clearTimeout(keyboardRefreshTimerRef.current);
    }
    keyboardRefreshTimerRef.current = window.setTimeout(() => {
      keyboardRefreshTimerRef.current = null;
      if (!busyRef.current) refresh({ silent: true });
    }, delay);
  }, [refresh]);

  const updateNativeBounds = useCallback(() => {
    if (!nativeAvailable) return;
    const api = window.claudeSessions?.internalBrowser;
    if (!api?.setBounds) return;

    // When the home page is showing (no native-frame host in the DOM), the native
    // WebContentsView must be explicitly hidden — otherwise it keeps its last bounds
    // and stays visible/click-capturing on top of the React home page underneath it.
    if (obscureNativeView || showHomePage) {
      void api.setBounds({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        visible: false,
      }, workspaceOwner).catch(() => {});
      return;
    }

    const host = nativeHostRef.current;
    if (!host) return;

    const rect = host.getBoundingClientRect();
    // The native view is positioned in window coordinates and is not clipped by
    // the renderer's layout, so a host rect that reaches outside the viewport
    // (docked DevTools shrinking the page, a column overflowing a narrow
    // window) would paint the browser over whatever sits beside the page.
    const viewport = {
      width: document.documentElement.clientWidth || window.innerWidth,
      height: document.documentElement.clientHeight || window.innerHeight,
    };
    const viewportBounds = clipViewRectToViewport(
      { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      viewport,
    );
    const previewRect = previewPanelRef.current?.getBoundingClientRect();
    // CSS overflow clips the renderer host, but not the native WebContentsView.
    // Mirror the preview panel's clip boundary so the page cannot cover the
    // tools divider or intercept its pointer events when the preview track is
    // shorter than the native host's minimum height.
    const previewBounds = previewRect
      ? clipViewRectToViewport({
        x: previewRect.left,
        y: previewRect.top,
        width: previewRect.width,
        height: previewRect.height,
      }, viewport)
      : null;
    const bounds = previewBounds
      ? clipViewRectToRect(viewportBounds, previewBounds)
      : viewportBounds;
    const running = !!snapshotRef.current?.running;
    void api.setBounds({
      ...bounds,
      visible: running && bounds.width >= 20 && bounds.height >= 20,
    }, workspaceOwner).catch(() => {});
  }, [nativeAvailable, obscureNativeView, showHomePage, workspaceOwner]);

  useEffect(() => {
    if (!nativeAvailable) return;
    const api = window.claudeSessions?.internalBrowser;
    void api?.setMode?.({ mode, addToContext }).catch(() => {});
  }, [addToContext, mode, nativeAvailable]);

  useEffect(() => {
    if (!nativeAvailable || !obscureNativeView || !snapshotRef.current?.running) return;
    void refresh({ silent: true, screenshot: true });
  }, [nativeAvailable, obscureNativeView, refresh]);

  useEffect(() => {
    if (!nativeAvailable) return;
    const host = nativeHostRef.current;
    const previewPanel = previewPanelRef.current;
    updateNativeBounds();

    const observer = host || previewPanel ? new ResizeObserver(() => updateNativeBounds()) : null;
    if (host) observer?.observe(host);
    if (previewPanel) observer?.observe(previewPanel);
    previewPanel?.addEventListener('scroll', updateNativeBounds, { passive: true });
    window.addEventListener('resize', updateNativeBounds);
    const id = window.setInterval(updateNativeBounds, 500);

    return () => {
      observer?.disconnect();
      previewPanel?.removeEventListener('scroll', updateNativeBounds);
      window.removeEventListener('resize', updateNativeBounds);
      window.clearInterval(id);
      void window.claudeSessions?.internalBrowser?.setBounds?.({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        visible: false,
      }, workspaceOwner).catch(() => {});
    };
  }, [nativeAvailable, updateNativeBounds, workspaceOwner]);

  useEffect(() => {
    updateNativeBounds();
  }, [snapshot?.running, nativeAvailable, showHomePage, updateNativeBounds]);

  // A page handed back from its own window is live the moment its window
  // closes, but the dock only learns that from a 1.5s status poll — long enough
  // to look broken. Refresh as soon as the main process announces the page.
  useEffect(() => {
    if (!nativeAvailable) return;
    return window.claudeSessions?.internalBrowser?.onOpened?.((rawPayload) => {
      const payload = rawPayload as typeof rawPayload & { workspaceOwner?: string };
      if (workspaceOwner && payload.workspaceOwner && payload.workspaceOwner !== workspaceOwner) return;
      void refresh({ silent: true }).then(() => updateNativeBounds());
    });
  }, [nativeAvailable, refresh, updateNativeBounds, workspaceOwner]);

  const sendBrowserInput = useCallback(async (
    body: Record<string, unknown>,
    failureMessage = t('errorBrowserInput'),
  ) => {
    await Promise.race([
      commandRef.current.catch(() => {}),
      new Promise((resolve) => window.setTimeout(resolve, 250)),
    ]);
    if (!snapshotRef.current?.running) return;
    setError(null);
    try {
      const focus = lastFrameClickRef.current;
      const res = await featureFetch('browser-use', 'browser', '/api/internal-browser', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: ownedBrowserBody(focus ? { ...body, focus } : body, workspaceOwner),
      });
      const data = await readInternalBrowserResponse<BrowserSnapshot>(res, `${failureMessage}.`);
      if (!res.ok || data.error) throw browserResponseError(res, data.error || failureMessage);
      applySnapshot(data);
      scheduleFullRefresh();
    } catch (err) {
      setError(err instanceof Error ? err : failureMessage);
    }
  }, [applySnapshot, scheduleFullRefresh, workspaceOwner]);

  const sendKeyboard = useCallback((body: Record<string, unknown>) => (
    sendBrowserInput(body, t('errorBrowserKeyboard'))
  ), [sendBrowserInput]);

  const sendScroll = useCallback((body: Record<string, unknown>) => (
    sendBrowserInput(body, t('errorBrowserScroll'))
  ), [sendBrowserInput]);

  const flushPendingType = useCallback(() => {
    const text = pendingTypeRef.current;
    if (!text) return Promise.resolve();

    pendingTypeRef.current = '';
    if (typeFlushTimerRef.current !== null) {
      window.clearTimeout(typeFlushTimerRef.current);
      typeFlushTimerRef.current = null;
    }

    return sendKeyboard({ action: 'type', text });
  }, [sendKeyboard]);

  const queueTypeText = useCallback((text: string) => {
    if (!text) return;
    pendingTypeRef.current += text;

    if (typeFlushTimerRef.current !== null) {
      window.clearTimeout(typeFlushTimerRef.current);
    }
    typeFlushTimerRef.current = window.setTimeout(() => {
      typeFlushTimerRef.current = null;
      void flushPendingType();
    }, 80);
  }, [flushPendingType]);

  const flushPendingScroll = useCallback(() => {
    const pending = pendingScrollRef.current;
    if (!pending) return Promise.resolve();

    pendingScrollRef.current = null;
    if (scrollFlushTimerRef.current !== null) {
      window.clearTimeout(scrollFlushTimerRef.current);
      scrollFlushTimerRef.current = null;
    }

    lastFrameClickRef.current = { x: pending.x, y: pending.y };
    return sendScroll({
      action: 'scroll',
      deltaX: clampWheelDelta(pending.deltaX),
      deltaY: clampWheelDelta(pending.deltaY),
    });
  }, [sendScroll]);

  const cancelPendingClick = useCallback(() => {
    if (pendingClickTimerRef.current === null) return;
    window.clearTimeout(pendingClickTimerRef.current);
    pendingClickTimerRef.current = null;
  }, []);

  const forwardBrowserKey = useCallback((event: BrowserKeyLike) => {
    if (event.defaultPrevented) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    cancelPendingClick();
    if (event.key.length === 1) {
      event.preventDefault();
      queueTypeText(event.key);
      return;
    }

    const key = browserPressKey(event);
    if (!key) return;
    event.preventDefault();
    void flushPendingType().then(() => sendKeyboard({ action: 'press', key }));
  }, [cancelPendingClick, flushPendingType, queueTypeText, sendKeyboard]);

  useEffect(() => {
    mountedRef.current = true;
    refresh();
    const lightId = window.setInterval(() => {
      if (!busyRef.current) refresh({ silent: true, screenshot: false });
    }, 1500);
    const castId = window.setInterval(() => {
      if (busyRef.current || !snapshotRef.current?.running || castRefreshInFlightRef.current) return;
      castRefreshInFlightRef.current = true;
      refresh({ silent: true }).finally(() => {
        castRefreshInFlightRef.current = false;
      });
    }, 900);

    return () => {
      mountedRef.current = false;
      window.clearInterval(lightId);
      window.clearInterval(castId);
      if (keyboardRefreshTimerRef.current !== null) {
        window.clearTimeout(keyboardRefreshTimerRef.current);
      }
      if (typeFlushTimerRef.current !== null) {
        window.clearTimeout(typeFlushTimerRef.current);
      }
      if (scrollFlushTimerRef.current !== null) {
        window.clearTimeout(scrollFlushTimerRef.current);
      }
      if (pendingClickTimerRef.current !== null) {
        window.clearTimeout(pendingClickTimerRef.current);
      }
    };
  }, [refresh]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (nativeAvailable) return;
      keyboardArmedRef.current = event.target instanceof Node && !!frameRef.current?.contains(event.target);
    };

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (nativeAvailable) return;
      if (!keyboardArmedRef.current || isAppTextEntryTarget(event.target)) return;
      forwardBrowserKey(event);
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [forwardBrowserKey, nativeAvailable]);

  const run = async (body: Record<string, unknown>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    clearFeatureReference('browser-use', 'browser');
    const command = (async () => {
      setBusy(true);
      setError(null);
      try {
        if (resetsKeyboardFocus(body.action)) {
          lastFrameClickRef.current = null;
        }
        const res = await featureFetch('browser-use', 'browser', '/api/internal-browser', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: ownedBrowserBody(body, workspaceOwner),
        });
        const data = await readInternalBrowserResponse<BrowserSnapshot>(res, 'Browser command failed.');
        if (res.status === 404 && (body.action === 'activate-page' || body.action === 'close-page')) {
          // A popup can close itself between the last snapshot and this click.
          // Reconcile the tab list instead of leaving a stale tab and error card.
          await refresh();
          return;
        }
        if (!res.ok || data.error) throw browserResponseError(res, data.error || t('errorBrowserCommand'));
        applySnapshot(data);
        if (!data.screenshot && data.running) scheduleFullRefresh();
      } catch (err) {
        setError(err instanceof Error ? err : t('errorBrowserCommand'));
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    })();
    commandRef.current = command;
    return command;
  };

  const runReplayCommand = useCallback(async (body: Record<string, unknown>) => {
    const res = await featureFetch('browser-use', 'browser', '/api/internal-browser', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: ownedBrowserBody(body, workspaceOwner),
    });
    const data = await readInternalBrowserResponse<BrowserSnapshot>(res, 'Browser replay command failed.');
    if (!res.ok || data.error) throw browserResponseError(res, data.error || t('errorBrowserReplay'));
    applySnapshot(data);
    if (!data.screenshot && data.running) scheduleFullRefresh();
    return data as BrowserSnapshot;
  }, [applySnapshot, scheduleFullRefresh, workspaceOwner]);

  const navigate = () => run({ action: 'navigate', url: address });
  const reloadPage = () => run({ action: 'reload' });
  const openNewPage = () => run({ action: 'new-page' });
  const clearBrowserData = async () => {
    const confirmed = window.confirm(
      t("clearDataConfirm"),
    );
    if (!confirmed) return;
    setDiagnosticText('');
    await run({ action: 'clear-data' });
  };

  const clickPreview = (event: MouseEvent<HTMLImageElement>) => {
    const img = imageRef.current;
    if (!img || busy) return;
    const point = browserPointFromClient(img, event.clientX, event.clientY);
    if (!point) return;
    const { x, y } = point;
    keyboardArmedRef.current = true;
    lastFrameClickRef.current = { x, y };
    frameRef.current?.focus({ preventScroll: true });
    const body = { action: mode, x, y, addToContext: mode === 'inspect' && addToContext };
    if (mode === 'click') {
      cancelPendingClick();
      pendingClickTimerRef.current = window.setTimeout(() => {
        pendingClickTimerRef.current = null;
        void run(body);
      }, 120);
      return;
    }
    void run(body);
  };

  const handleFrameWheel = (event: WheelEvent<HTMLDivElement>) => {
    const img = imageRef.current;
    if (!img || !snapshotRef.current?.running) return;
    const point = browserPointFromClient(img, event.clientX, event.clientY);
    if (!point) return;
    const deltaX = normalizeWheelDelta(event.deltaX, event.deltaMode);
    const deltaY = normalizeWheelDelta(event.deltaY, event.deltaMode);
    if (!deltaX && !deltaY) return;

    event.preventDefault();
    event.stopPropagation();
    cancelPendingClick();
    keyboardArmedRef.current = true;
    lastFrameClickRef.current = point;
    frameRef.current?.focus({ preventScroll: true });

    const pending = pendingScrollRef.current;
    pendingScrollRef.current = {
      x: point.x,
      y: point.y,
      deltaX: clampWheelDelta((pending?.deltaX ?? 0) + deltaX),
      deltaY: clampWheelDelta((pending?.deltaY ?? 0) + deltaY),
    };

    if (scrollFlushTimerRef.current === null) {
      scrollFlushTimerRef.current = window.setTimeout(() => {
        scrollFlushTimerRef.current = null;
        void flushPendingScroll();
      }, 45);
    }
  };

  const handleFramePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const text = event.clipboardData.getData('text');
    if (!text) return;
    event.preventDefault();
    queueTypeText(text);
  };

  const loadDiagnostics = useCallback(async (nextPanel: BrowserPanel = panel) => {
    if (nextPanel === 'context' || nextPanel === 'actions' || nextPanel === 'extensions') return;
    setDiagnosticLoading(true);
    setError(null);
    try {
      const action = nextPanel === 'network' ? 'network-summary' : nextPanel === 'console' ? 'console-summary' : 'history-list';
      const body: Record<string, unknown> = { action, limit: 200 };
      if (nextPanel === 'network') {
        if (networkMethodFilter) body.method = networkMethodFilter;
        if (networkResourceFilter) body.resourceType = networkResourceFilter;
        if (networkSearch.trim()) body.urlContains = networkSearch.trim();
      } else if (nextPanel === 'console') {
        if (consoleLevelFilter) body.level = consoleLevelFilter;
        if (consoleSearch.trim()) body.textContains = consoleSearch.trim();
      } else if (nextPanel === 'history') {
        if (historySearch.trim()) body.query = historySearch.trim();
      }
      const res = await featureFetch('browser-use', 'browser', '/api/internal-browser', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: ownedBrowserBody(body, workspaceOwner),
      });
      const data = await readInternalBrowserResponse<Record<string, any>>(res, t('errorLoadDiagnostics'));
      if (!res.ok || data.error) throw browserResponseError(res, data.error || t('errorLoadDiagnostics'));
      setDiagnosticText(typeof data.text === 'string' ? data.text : JSON.stringify(data, null, 2));
      if (nextPanel === 'network') {
        setNetworkEntries(Array.isArray(data.entries) ? data.entries : []);
      } else if (nextPanel === 'console') {
        setConsoleEntries(Array.isArray(data.entries) ? data.entries : []);
      } else if (nextPanel === 'history') {
        setHistoryEntries(Array.isArray(data.entries) ? data.entries : []);
      }
    } catch (err) {
      setError(err instanceof Error ? err : t('errorLoadDiagnostics'));
    } finally {
      setDiagnosticLoading(false);
    }
  }, [panel, networkMethodFilter, networkResourceFilter, networkSearch, consoleLevelFilter, consoleSearch, historySearch, workspaceOwner]);

  const clearDiagnosticsPanel = useCallback(async () => {
    if (panel === 'context' || panel === 'actions') return;
    const action = panel === 'network' ? 'clear-network' : panel === 'console' ? 'clear-console' : 'history-clear';
    setDiagnosticLoading(true);
    setError(null);
    try {
      const res = await featureFetch('browser-use', 'browser', '/api/internal-browser', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: ownedBrowserBody({ action }, workspaceOwner),
      });
      const data = await readInternalBrowserResponse<Record<string, any>>(res, t('errorClearDiagnostics'));
      if (!res.ok || data.error) throw browserResponseError(res, data.error || t('errorClearDiagnostics'));
      await refresh({ silent: true, screenshot: false });
    } catch (err) {
      setError(err instanceof Error ? err : t('errorClearDiagnostics'));
    } finally {
      setDiagnosticLoading(false);
    }
    setDiagnosticText('');
    setNetworkEntries([]);
    setConsoleEntries([]);
    setHistoryEntries([]);
    await loadDiagnostics(panel);
  }, [loadDiagnostics, panel, refresh, workspaceOwner]);

  useEffect(() => {
    if (panel === 'network' || panel === 'console' || panel === 'history') void loadDiagnostics(panel);
  }, [
    panel,
    loadDiagnostics,
    snapshot?.diagnostics?.networkEvents,
    snapshot?.diagnostics?.consoleEvents,
    networkMethodFilter,
    networkResourceFilter,
    networkSearch,
    consoleLevelFilter,
    consoleSearch,
    historySearch,
  ]);

  const handleConsoleScroll = useCallback(() => {
    const el = consoleListRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    setConsoleAtBottom(atBottom);
  }, []);

  const scrollConsoleToLatest = useCallback(() => {
    const el = consoleListRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    setConsoleAtBottom(true);
  }, []);

  useEffect(() => {
    if (panel !== 'console' || !consoleAtBottom) return;
    scrollConsoleToLatest();
  }, [panel, consoleEntries, consoleAtBottom, scrollConsoleToLatest]);

  useEffect(() => {
    if (!showHomePage) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await featureFetch('browser-use', 'browser', '/api/internal-browser', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: ownedBrowserBody({ action: 'history-top-sites', limit: 8 }, workspaceOwner),
        });
        const data = await readInternalBrowserResponse<Record<string, any>>(res, t('errorLoadTopSites'));
        if (!cancelled && res.ok && Array.isArray(data.entries)) setTopSites(data.entries);
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, [showHomePage, workspaceOwner]);

  const loadExtensions = useCallback(async () => {
    const api = window.claudeSessions?.internalBrowser;
    if (!api?.listExtensions) return;
    setExtensionsLoading(true);
    setError(null);
    try {
      const data = await api.listExtensions();
      if (!mountedRef.current) return;
      setExtensions(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err instanceof Error ? err : t('errorLoadExtensions'));
    } finally {
      setExtensionsLoading(false);
    }
  }, []);

  const loadExtensionRuntime = useCallback(async () => {
    const api = window.claudeSessions?.internalBrowser;
    if (!api?.getExtensionRuntime) return;
    try {
      const data = await api.getExtensionRuntime();
      if (!mountedRef.current) return;
      setExtensionRuntime(Array.isArray(data) ? data : []);
    } catch {
      if (!mountedRef.current) return;
      setExtensionRuntime([]);
    }
  }, []);

  const openExtensionOptions = useCallback(async (runtime: BrowserExtensionRuntimeInfo) => {
    if (!runtime.optionsUrl) return;
    const api = window.claudeSessions?.internalBrowser;
    if (!api?.openExtensionOptions) return;
    try {
      await api.openExtensionOptions(runtime.optionsUrl, runtime.openInTab !== false);
    } catch {
      setError(t('errorOpenExtOptions'));
    }
  }, []);

  const openExtensionPopup = useCallback(async (runtime: BrowserExtensionRuntimeInfo, iconRect: BrowserExtensionIconRect | null) => {
    const api = window.claudeSessions?.internalBrowser;
    if (!api?.openExtensionPopup) return;
    if (!runtime.popupUrl) {
      if (runtime.optionsUrl) return void openExtensionOptions(runtime);
      setError(t('errorNoPopupOptions', { name: runtime.name }));
      return;
    }
    try {
      await api.openExtensionPopup(runtime.popupUrl, iconRect ?? undefined);
    } catch {
      setError(t('errorOpenPopup', { name: runtime.name }));
    }
  }, [openExtensionOptions]);

  const triggerExtensionAction = useCallback(async (runtime: BrowserExtensionRuntimeInfo, iconRect: BrowserExtensionIconRect | null) => {
    const api = window.claudeSessions?.internalBrowser;
    if (!api || !runtime.enabled) return;
    if (runtime.popupUrl) {
      await openExtensionPopup(runtime, iconRect);
      return;
    }
    if (!runtime.hasAction || !runtime.electronId) {
      if (runtime.optionsUrl) return void openExtensionOptions(runtime);
      setError(t('errorNoPopupActionOptions', { name: runtime.name }));
      return;
    }
    try {
      await api.triggerExtensionAction?.(runtime.electronId || runtime.folderId);
    } catch {
      if (runtime.optionsUrl) {
        await openExtensionOptions(runtime);
      } else {
        setError(t('errorTriggerAction', { name: runtime.name }));
      }
    }
  }, [openExtensionOptions, openExtensionPopup]);

  const showExtensionIconContextMenu = useCallback((runtime: BrowserExtensionRuntimeInfo, event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const api = window.claudeSessions?.internalBrowser;
    if (!api?.showExtensionIconMenu) return;
    api.showExtensionIconMenu(runtime.folderId, {
      x: Number.isFinite(event.screenX) ? event.screenX : 0,
      y: Number.isFinite(event.screenY) ? event.screenY : 0,
    }).catch(() => {});
  }, []);

  const installExtension = useCallback(async () => {
    const api = window.claudeSessions?.internalBrowser;
    const installMethod = api?.installExtensionFromUnpacked || api?.installExtension;
    const sourcePath = await window.claudeSessions?.showOpenDirectoryDialog?.();
    if (!installMethod || !sourcePath) return;
    setExtensionsLoading(true);
    setError(null);
    try {
      const data = await installMethod(sourcePath);
      if (!mountedRef.current) return;
      setExtensions(Array.isArray(data) ? data : []);
      await loadExtensionRuntime();
    } catch (err) {
      setError(err instanceof Error ? err : t('errorInstallExtension'));
    } finally {
      setExtensionsLoading(false);
    }
  }, [loadExtensionRuntime]);

  // Debounced address-bar suggestions from history, while the input is focused.
  useEffect(() => {
    const query = address.trim();
    if (!query || document.activeElement !== addressInputRef.current) {
      setSuggestionsOpen(false);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await featureFetch('browser-use', 'browser', '/api/internal-browser', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: ownedBrowserBody({ action: 'history-list', query, limit: 6 }, workspaceOwner),
        });
        const data = await readInternalBrowserResponse<Record<string, any>>(res, t('errorLoadSuggestions'));
        const entries: HistorySuggestion[] = Array.isArray(data.entries) ? data.entries : [];
        setAddressSuggestions(entries);
        setSuggestionsOpen(entries.length > 0);
      } catch { /* ignore */ }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [address, workspaceOwner]);

  // Close the address suggestion dropdown on outside click or Escape.
  useEffect(() => {
    if (!suggestionsOpen) return;
    const onPointerDown = (event: globalThis.MouseEvent) => {
      if (!addressFormRef.current?.contains(event.target as Node)) {
        setSuggestionsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSuggestionsOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [suggestionsOpen]);

  // Close the "Add extension" source menu on outside click or Escape.
  useEffect(() => {
    if (!addExtensionMenuOpen) return;
    const onPointerDown = (event: globalThis.MouseEvent) => {
      if (!addExtensionMenuRef.current?.contains(event.target as Node)) {
        setAddExtensionMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAddExtensionMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [addExtensionMenuOpen]);

  const importExtensionFromZip = useCallback(async () => {
    const api = window.claudeSessions?.internalBrowser;
    const showOpenFileDialog = window.claudeSessions?.showOpenFileDialog;
    if (!api?.importExtensionFromZip || !showOpenFileDialog) return;
    const zipPath = await showOpenFileDialog({
      title: t('importExtZipTitle'),
      filters: [{ name: 'Zip archives', extensions: ['zip'] }],
    });
    if (!zipPath) return;
    setExtensionsLoading(true);
    setError(null);
    try {
      const data = await api.importExtensionFromZip(zipPath);
      if (!mountedRef.current) return;
      setExtensions(Array.isArray(data) ? data : []);
      await loadExtensionRuntime();
    } catch (err) {
      setError(err instanceof Error ? err : t('errorInstallZip'));
    } finally {
      setExtensionsLoading(false);
    }
  }, [loadExtensionRuntime]);

  const importExtensionFromCrx = useCallback(async () => {
    const api = window.claudeSessions?.internalBrowser;
    const showOpenFileDialog = window.claudeSessions?.showOpenFileDialog;
    if (!api?.importExtensionFromCrx || !showOpenFileDialog) return;
    const crxPath = await showOpenFileDialog({
      title: t('importExtCrxTitle'),
      filters: [{ name: 'Chrome extension packages', extensions: ['crx'] }],
    });
    if (!crxPath) return;
    setExtensionsLoading(true);
    setError(null);
    try {
      const data = await api.importExtensionFromCrx(crxPath);
      if (!mountedRef.current) return;
      setExtensions(Array.isArray(data) ? data : []);
      await loadExtensionRuntime();
    } catch (err) {
      setError(err instanceof Error ? err : t('errorInstallCrx'));
    } finally {
      setExtensionsLoading(false);
    }
  }, [loadExtensionRuntime]);

  const importExtensionFromChromeWebStore = useCallback(async (input: string) => {
    const api = window.claudeSessions?.internalBrowser;
    if (!api?.importExtensionFromChromeWebStore) return;
    setCwsInputOpen(false);
    setCwsInputValue('');
    setExtensionsLoading(true);
    setError(null);
    try {
      const data = await api.importExtensionFromChromeWebStore(input.trim());
      if (!mountedRef.current) return;
      setExtensions(Array.isArray(data) ? data : []);
      await loadExtensionRuntime();
    } catch (err) {
      setError(err instanceof Error ? err : t('errorImportCws'));
    } finally {
      setExtensionsLoading(false);
    }
  }, [loadExtensionRuntime]);

  const handleToggleExtension = useCallback(async (id: string, enabled: boolean) => {
    const api = window.claudeSessions?.internalBrowser;
    if (!api?.toggleExtension) return;
    setExtensionsLoading(true);
    setError(null);
    try {
      const data = await api.toggleExtension(id, enabled);
      if (!mountedRef.current) return;
      setExtensions(Array.isArray(data) ? data : []);
      await loadExtensionRuntime();
    } catch (err) {
      setError(err instanceof Error ? err : t('errorUpdateExtension'));
    } finally {
      setExtensionsLoading(false);
    }
  }, [loadExtensionRuntime]);

  const handleRemoveExtension = useCallback(async (id: string, name?: string) => {
    const api = window.claudeSessions?.internalBrowser;
    if (!api?.removeExtension) return;
    // Removal permanently deletes the extension's stored data (IndexedDB, chrome.storage,
    // service-worker registration) — for a wallet that means its accounts/keys. Confirm
    // first; this can't be undone.
    const label = name && name.trim() ? name.trim() : 'this extension';
    const confirmed = window.confirm(
      t('removeExtConfirm', { label }),
    );
    if (!confirmed) return;
    setExtensionsLoading(true);
    setError(null);
    try {
      const data = await api.removeExtension(id);
      if (!mountedRef.current) return;
      setExtensions(Array.isArray(data) ? data : []);
      await loadExtensionRuntime();
    } catch (err) {
      setError(err instanceof Error ? err : t('errorRemoveExtension'));
    } finally {
      setExtensionsLoading(false);
    }
  }, [loadExtensionRuntime]);

  const handleReloadExtension = useCallback(async (id: string) => {
    const api = window.claudeSessions?.internalBrowser;
    if (!api?.reloadExtension) return;
    setExtensionsLoading(true);
    setError(null);
    try {
      const data = await api.reloadExtension(id);
      if (!mountedRef.current) return;
      setExtensions(Array.isArray(data) ? data : []);
      await loadExtensionRuntime();
    } catch (err) {
      setError(err instanceof Error ? err : t('errorReloadExtension'));
    } finally {
      setExtensionsLoading(false);
    }
  }, [loadExtensionRuntime]);

  useEffect(() => {
    if (!extensionsAvailable) return;
    if (panel === 'extensions') {
      void Promise.all([loadExtensions(), loadExtensionRuntime()]);
      return;
    }
    void loadExtensionRuntime();
  }, [extensionsAvailable, loadExtensions, loadExtensionRuntime, panel]);

  // Apply runtime pushed from the main process when an extension updates its badge
  // (chrome.action.setBadgeText), so the toolbar icon refreshes without a panel change.
  useEffect(() => {
    if (!extensionsAvailable) return;
    const api = window.claudeSessions?.internalBrowser;
    if (!api?.onExtensionRuntimeChanged) return;
    const unsubscribe = api.onExtensionRuntimeChanged((runtime) => {
      if (!mountedRef.current) return;
      setExtensionRuntime(Array.isArray(runtime) ? runtime : []);
    });
    return unsubscribe;
  }, [extensionsAvailable]);

  useEffect(() => {
    if (!extensionsAvailable) return;
    const id = window.setInterval(() => {
      if (busyRef.current || !snapshotRef.current?.running) return;
      void loadExtensionRuntime();
    }, 3000);
    return () => window.clearInterval(id);
  }, [extensionsAvailable, loadExtensionRuntime]);

  const startToolsResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture?.(event.pointerId);

    const content = browserContentRef.current;
    const rect = content?.getBoundingClientRect();
    const computed = content ? window.getComputedStyle(content) : null;
    const columnCount = computed?.gridTemplateColumns.split(' ').filter(Boolean).length || 1;
    const horizontal = columnCount > 1;
    const available = horizontal ? rect?.width || window.innerWidth : rect?.height || window.innerHeight;
    const maxSize = clampNumber(
      available - BROWSER_PREVIEW_MIN_SIZE,
      BROWSER_TOOLS_MIN_SIZE,
      BROWSER_TOOLS_MAX_SIZE,
    );
    const startSize = toolsSize;
    const startX = event.clientX;
    const startY = event.clientY;

    document.body.classList.add(horizontal ? 'resizing-browser-tools-x' : 'resizing-browser-tools-y');

    const onMove = (moveEvent: PointerEvent) => {
      moveEvent.preventDefault();
      const delta = horizontal ? moveEvent.clientX - startX : moveEvent.clientY - startY;
      setToolsSize(clampNumber(startSize - delta, BROWSER_TOOLS_MIN_SIZE, maxSize));
    };

    const onDone = () => {
      document.body.classList.remove('resizing-browser-tools-x', 'resizing-browser-tools-y');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onDone);
      window.removeEventListener('pointercancel', onDone);
      setToolsSize((size) => {
        const next = clampNumber(size, BROWSER_TOOLS_MIN_SIZE, maxSize);
        saveStoredNumber(BROWSER_TOOLS_SIZE_STORAGE_KEY, next);
        return next;
      });
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onDone, { once: true });
    window.addEventListener('pointercancel', onDone, { once: true });
  }, [toolsSize]);

  const contextCount = snapshot?.contextItems.length ?? 0;
  const savedActionRecordings = snapshot?.savedActionRecordings || [];
  const savedActionCount = savedActionRecordings.length;
  const actionRecordings = browserActionRecordings(snapshot?.contextItems || [], savedActionRecordings);
  const actionCount = actionRecordings.length;
  const savedActionIds = new Set(savedActionRecordings.map((item) => item.id));
  const pages = snapshot?.pages || [];
  const activePage = pages.find((page) => page.active);
  const popups = snapshot?.popups || [];
  const popupCount = popups.length;
  const passkeyChallengePage = findNativePasskeyChallenge(snapshot);
  const networkCount = snapshot?.diagnostics?.networkEvents ?? 0;
  const consoleCount = snapshot?.diagnostics?.consoleEvents ?? 0;
  const networkRows = useMemo(() => {
    const merged = mergeNetworkEntries(networkEntries);
    if (!networkStatusBucket) return merged;
    return merged.filter((row) => networkStatusBucketOf(row) === networkStatusBucket);
  }, [networkEntries, networkStatusBucket]);
  const extensionRuntimeByFolderId = new Map(
    extensionRuntime
      .filter((runtime) => runtime && runtime.folderId)
      .map((runtime) => [runtime.folderId, runtime]),
  );
  extensionRuntime.forEach((runtime) => {
    if (runtime.electronId) extensionRuntimeByFolderId.set(runtime.electronId, runtime);
  });
  const extensionCount = extensions.length;
  const selectedDevice = DEVICE_PRESETS.find((preset) => preset.key === deviceKey) || DEVICE_PRESETS[0];
  const fixedDeviceSize = selectedDevice.width && selectedDevice.height
    ? {
        width: deviceRotated ? selectedDevice.height : selectedDevice.width,
        height: deviceRotated ? selectedDevice.width : selectedDevice.height,
      }
    : null;
  const deviceFrameStyle = fixedDeviceSize
    ? ({
        '--browser-device-width': `${fixedDeviceSize.width}px`,
        '--browser-device-height': `${fixedDeviceSize.height}px`,
      } as CSSProperties)
    : undefined;
  const deviceSizeLabel = fixedDeviceSize
    ? `${fixedDeviceSize.width}x${fixedDeviceSize.height}`
    : snapshot?.viewport
      ? `${snapshot.viewport.width}x${snapshot.viewport.height}`
      : t('deviceSizeAuto');
  const showObscuredNativePreview = nativeAvailable && obscureNativeView;
  const recording = snapshot?.recording;
  const recordingActive = recording?.active === true;
  const recordingActionCount = recording?.actionCount ?? 0;

  const browserDeviceInfo = useCallback((): BrowserRecordedDevice => ({
    key: selectedDevice.key,
    label: selectedDevice.label,
    width: fixedDeviceSize?.width ?? snapshot?.viewport?.width,
    height: fixedDeviceSize?.height ?? snapshot?.viewport?.height,
    rotated: deviceRotated,
    responsive: !fixedDeviceSize,
  }), [
    deviceRotated,
    fixedDeviceSize?.height,
    fixedDeviceSize?.width,
    selectedDevice.key,
    selectedDevice.label,
    snapshot?.viewport?.height,
    snapshot?.viewport?.width,
  ]);

  const toggleActionRecording = () => {
    if (recordingActive) return run({ action: 'stop-recording' });
    return run({ action: 'start-recording', device: browserDeviceInfo() });
  };

  const cancelActionRecording = () => run({ action: 'cancel-recording' });

  const saveActionRecording = (item: BrowserActionRecordingContext) => (
    run({ action: 'save-action-recording', id: item.id })
  );

  const removeSavedActionRecording = (item: BrowserActionRecordingContext) => (
    run({ action: 'remove-saved-action-recording', id: item.id })
  );

  const playActionRecording = useCallback(async (item: BrowserActionRecordingContext) => {
    if (busyRef.current || replayingRecordingId) return;

    const command = (async () => {
      setBusy(true);
      setError(null);
      setReplayingRecordingId(item.id);

      try {
        if (item.device?.key && isBrowserDeviceKey(item.device.key)) {
          setDeviceKey(item.device.key);
        }
        if (typeof item.device?.rotated === 'boolean') {
          setDeviceRotated(item.device.rotated);
        }
        if (item.device) await waitForBrowserReplay(260);

        if (item.start?.url) {
          await runReplayCommand({ action: 'navigate', url: item.start.url });
          await waitForBrowserReplay(700);
        }

        for (const action of item.actions) {
          if (action.type === 'viewport') {
            if (action.device?.key && isBrowserDeviceKey(action.device.key)) {
              setDeviceKey(action.device.key);
            }
            if (typeof action.device?.rotated === 'boolean') {
              setDeviceRotated(action.device.rotated);
            }
            await waitForBrowserReplay(180);
            continue;
          }

          if (action.type === 'navigation') {
            const url = action.page?.url;
            if (!url) continue;
            await runReplayCommand({ action: 'navigate', url });
            await waitForBrowserReplay(700);
            continue;
          }

          if (action.type === 'click') {
            const point = scaledRecordedPoint(action.point, action.viewport, snapshotRef.current?.viewport);
            if (!point) continue;
            await runReplayCommand({ action: 'click', x: point.x, y: point.y });
            await waitForBrowserReplay(220);
            continue;
          }

          if (action.type === 'scroll') {
            const focus = scaledRecordedPoint(action.point, action.viewport, snapshotRef.current?.viewport)
              || viewportCenter(snapshotRef.current?.viewport);
            await runReplayCommand({
              action: 'scroll',
              deltaX: clampWheelDelta(action.deltaX),
              deltaY: clampWheelDelta(action.deltaY),
              focus,
            });
            await waitForBrowserReplay(180);
          }
        }

        await refresh({ silent: true, screenshot: false });
      } catch (err) {
        setError(err instanceof Error ? err : t('errorPlayRecording'));
      } finally {
        setReplayingRecordingId(null);
        setBusy(false);
      }
    })();

    commandRef.current = command;
    await command;
  }, [refresh, replayingRecordingId, runReplayCommand]);

  useEffect(() => {
    saveStoredString(BROWSER_DEVICE_STORAGE_KEY, deviceKey);
    updateNativeBounds();
    void refresh({ silent: true, screenshot: false });
  }, [deviceKey, refresh, updateNativeBounds]);

  useEffect(() => {
    saveStoredBoolean(BROWSER_DEVICE_ROTATED_STORAGE_KEY, deviceRotated);
    updateNativeBounds();
    void refresh({ silent: true, screenshot: false });
  }, [deviceRotated, refresh, updateNativeBounds]);

  useEffect(() => {
    if (!recordingActive) return;
    void (async () => {
      try {
        const res = await featureFetch('browser-use', 'browser', '/api/internal-browser', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: ownedBrowserBody({
            action: 'record-viewport',
            reason: 'device-changed',
            device: browserDeviceInfo(),
          }, workspaceOwner),
        });
        const data = await readInternalBrowserResponse<BrowserSnapshot>(res, t('errorRecordViewport'));
        if (!data.error) applySnapshot(data);
      } catch {
        // Recording is best-effort; ignore background bridge failures here.
      }
    })();
  }, [browserDeviceInfo, deviceKey, deviceRotated, fixedDeviceSize?.width, fixedDeviceSize?.height, recordingActive, applySnapshot, workspaceOwner]);

  return (
    <div id="browser-workspace">
      <div id="browser-toolbar">
        <div className="browser-nav-buttons">
          <button onClick={() => run({ action: 'back' })} disabled={busy || !snapshot?.running} aria-label={t("backAria")} title={t("backAria")}>
            <ArrowLeft size={15} strokeWidth={2.3} aria-hidden="true" />
          </button>
          <button onClick={() => run({ action: 'forward' })} disabled={busy || !snapshot?.running} aria-label={t("forwardAria")} title={t("forwardAria")}>
            <ArrowRight size={15} strokeWidth={2.3} aria-hidden="true" />
          </button>
          <button onClick={reloadPage} disabled={busy || !snapshot?.running} aria-label={t("reloadAria")} title={t("reloadAria")}>
            <RefreshCw size={14} strokeWidth={2.3} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={toolsOpen ? 'active' : undefined}
            onClick={() => setToolsOpen((open) => !open)}
            aria-label={toolsOpen ? t("hideTools") : t("showTools")}
            aria-pressed={toolsOpen}
            title={toolsOpen ? t("hideTools") : t("showTools")}
          >
            <Wrench size={14} strokeWidth={2.3} aria-hidden="true" />
          </button>
        </div>
        <form
          id="browser-address-form"
          ref={addressFormRef}
          onSubmit={(event) => {
            event.preventDefault();
            if (activeSuggestionIndex >= 0 && addressSuggestions[activeSuggestionIndex]) {
              const chosen = addressSuggestions[activeSuggestionIndex];
              setAddress(chosen.url);
              setSuggestionsOpen(false);
              void run({ action: 'navigate', url: chosen.url });
              return;
            }
            setSuggestionsOpen(false);
            navigate();
          }}
        >
          <input
            ref={addressInputRef}
            value={address}
            onContextMenu={(event) => {
              const showMenu = window.claudeSessions?.internalBrowser?.showAddressBarContextMenu;
              if (!showMenu) return;
              event.preventDefault();
              event.currentTarget.focus();
              void showMenu().catch(() => {});
            }}
            onChange={(event) => {
              setAddress(event.target.value);
              setActiveSuggestionIndex(-1);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                if (!suggestionsOpen || addressSuggestions.length === 0) return;
                event.preventDefault();
                setActiveSuggestionIndex((index) => Math.min(index + 1, addressSuggestions.length - 1));
              } else if (event.key === 'ArrowUp') {
                if (!suggestionsOpen || addressSuggestions.length === 0) return;
                event.preventDefault();
                setActiveSuggestionIndex((index) => Math.max(index - 1, -1));
              } else if (event.key === 'Escape') {
                setSuggestionsOpen(false);
              }
            }}
            placeholder={t("addressPlaceholder")}
            disabled={busy}
          />
          <button type="submit" disabled={busy}>{snapshot?.running ? t("btnGo") : t("btnStart")}</button>
          {suggestionsOpen && addressSuggestions.length > 0 && (
            <ul className="browser-address-suggestions" role="listbox">
              {addressSuggestions.map((suggestion, index) => (
                <li key={suggestion.url}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === activeSuggestionIndex}
                    className={index === activeSuggestionIndex ? 'active' : ''}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      setAddress(suggestion.url);
                      setSuggestionsOpen(false);
                      void run({ action: 'navigate', url: suggestion.url });
                    }}
                  >
                    <span className="browser-address-suggestion-title">{suggestion.title || suggestion.url}</span>
                    <span className="browser-address-suggestion-url">{suggestion.url}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </form>
        {extensionsAvailable && extensionRuntime.length > 0 && (
          <div className="browser-ext-icons" role="toolbar" aria-label={t("extListAria")}>
            {extensionRuntime
              .filter((runtime) => runtime.enabled && runtime.hasAction)
              .map((runtime) => (
                <ExtensionIconButton
                  key={runtime.folderId}
                  ext={runtime}
                  onOpen={(iconRect) => void triggerExtensionAction(runtime, iconRect)}
                  onContextMenu={(event) => showExtensionIconContextMenu(runtime, event)}
                />
              ))}
          </div>
        )}
      </div>

      <div id="browser-subbar">
            {mode === 'inspect' && (
              <label className="browser-check">
                <input
                  type="checkbox"
              checked={addToContext}
              onChange={(event) => setAddToContext(event.target.checked)}
            />
            <span>{t("addSelectedToContext")}</span>
          </label>
        )}
        <span className="browser-status">
          {busy ? t("statusWorking") : snapshot?.running ? snapshot.title || snapshot.url : t("statusStopped")}
        </span>
        {popupCount > 0 && (
          <div className="browser-page-tabs browser-popup-tabs" role="list" aria-label={ui('openBrowserPopups')}>
            {popups.map((page) => (
              <button
                key={page.id}
                type="button"
                className={isGooglePasskeyChallengeUrl(page.url) ? 'warning' : ''}
                title={page.title || page.url}
                onClick={() => run({ action: 'activate-page', id: page.id })}
              >
                <span>{t("popupPrefix", { label: pageLabel(page) })}</span>
                <span
                  className="browser-page-close"
                  role="button"
                  tabIndex={0}
                  aria-label={t("closePageAria", { label: pageLabel(page) })}
                  onClick={(event) => {
                    event.stopPropagation();
                    run({ action: 'close-page', id: page.id });
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    event.stopPropagation();
                    run({ action: 'close-page', id: page.id });
                  }}
                >
                  <X size={11} strokeWidth={2.4} aria-hidden="true" />
                </span>
              </button>
            ))}
          </div>
        )}
        <div className="browser-device-toolbar">
          <select
            value={deviceKey}
            onChange={(event) => setDeviceKey(event.target.value as BrowserDeviceKey)}
            aria-label={t("browserDeviceAria")}
          >
            {DEVICE_PRESETS.map((preset) => (
              <option key={preset.key} value={preset.key}>{preset.key === "responsive" ? t("deviceResponsive") : preset.key === "laptop" ? t("deviceLaptop") : preset.key === "desktop" ? t("deviceDesktop") : preset.label}</option>
            ))}
          </select>
          <button
            type="button"
            className="browser-device-rotate"
            disabled={!fixedDeviceSize}
            aria-label={t("rotateDeviceTitle")}
            title={t("rotateDeviceTitle")}
            onClick={() => setDeviceRotated((value) => !value)}
          >
            <RotateCwSquare size={13} strokeWidth={2.2} aria-hidden="true" />
          </button>
          <span className="browser-device-size">{deviceSizeLabel}</span>
        </div>
        {snapshot?.running && (
          <div className="browser-page-tabs" role="tablist" aria-label={t("openPagesAria")}>
            {pages.map((page) => (
              <button
                key={page.id}
                type="button"
                className={page.active ? 'active' : ''}
                title={page.title || page.url}
                onClick={() => run({ action: 'activate-page', id: page.id })}
                onContextMenu={(event) => {
                  const showMenu = window.claudeSessions?.internalBrowser?.showPageTabMenu;
                  if (!showMenu) return;
                  event.preventDefault();
                  void showMenu({ openWindow: t("openNewWindowAria"), close: t("closeTabMenuLabel") })
                    .then(({ choice }) => {
                      if (choice === 'open-window') run({ action: 'open-page-window', id: page.id });
                      else if (choice === 'close') run({ action: 'close-page', id: page.id });
                    })
                    .catch(() => {});
                }}
              >
                <span>{pageLabel(page)}</span>
                <span
                  className="browser-page-close"
                  role="button"
                  tabIndex={0}
                  aria-label={t("closePageAria", { label: pageLabel(page) })}
                  onClick={(event) => {
                    event.stopPropagation();
                    run({ action: 'close-page', id: page.id });
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    event.stopPropagation();
                    run({ action: 'close-page', id: page.id });
                  }}
                >
                  <X size={11} strokeWidth={2.4} aria-hidden="true" />
                </span>
              </button>
            ))}
            <button
              type="button"
              className="browser-page-new-tab"
              title={t("openNewTabTitle")}
              aria-label={t("openNewTabTitle")}
              onClick={openNewPage}
              disabled={busy}
            >
              +
            </button>
          </div>
        )}
        <button
          type="button"
          className="browser-light-btn"
          onClick={() => activePage && run({ action: 'open-page-window', id: activePage.id })}
          disabled={busy || !activePage}
          aria-label={t("openNewWindowAria")}
          title={t("openNewWindowAria")}
        >
          <SquareArrowOutUpRight size={13} strokeWidth={2.3} aria-hidden="true" />
        </button>
        <div className="browser-mode-toggle" role="radiogroup" aria-label={t("interactionModeAria")}>
          <button
            type="button"
            className={mode === 'inspect' ? 'active' : ''}
            onClick={() => setMode('inspect')}
            aria-label={t("modeInspect")}
            title={t("modeInspect")}
          >
            <Inspect size={13} strokeWidth={2.2} aria-hidden="true" />
            <span className="browser-btn-label">{t("modeInspect")}</span>
          </button>
          <button
            type="button"
            className={mode === 'click' ? 'active' : ''}
            onClick={() => setMode('click')}
            aria-label={t("modeClick")}
            title={t("modeClick")}
          >
            <MousePointer2 size={13} strokeWidth={2.2} aria-hidden="true" />
            <span className="browser-btn-label">{t("modeClick")}</span>
          </button>
        </div>
        <button className="browser-light-btn" onClick={reloadPage} disabled={busy || !snapshot?.running} aria-label={t("btnRefresh")} title={t("btnRefresh")}>
          <RefreshCw size={13} strokeWidth={2.3} aria-hidden="true" />
          <span className="browser-btn-label">{t("btnRefresh")}</span>
        </button>
        <button className="browser-light-btn" onClick={() => run({ action: 'focus' })} disabled={busy || !snapshot?.running} aria-label={t("btnFocus")} title={t("btnFocus")}>
          <Focus size={13} strokeWidth={2.3} aria-hidden="true" />
          <span className="browser-btn-label">{t("btnFocus")}</span>
        </button>
        <button className="browser-light-btn" onClick={() => run({ action: 'stop' })} disabled={busy || !snapshot?.running} aria-label={t("btnStop")} title={t("btnStop")}>
          <Square size={12} strokeWidth={2.3} aria-hidden="true" />
          <span className="browser-btn-label">{t("btnStop")}</span>
        </button>
      </div>

      {error && (
        <FeatureErrorBlock
          key={errorSequence}
          message={error}
          target={{ feature: 'browser-use', pageId: snapshot?.activePageId ?? 'unavailable', epoch: snapshot?.pages?.find(page => page.id === snapshot.activePageId)?.epoch ?? null }}
          operation="Internal browser bridge"
          reference={diagnosticReference}
          compact
        />
      )}
      {passkeyChallengePage && (
        <div className="browser-warning">
          <span>{t("passkeyWarning")}</span>
          <button type="button" onClick={() => run({ action: 'auth-fallback' })} disabled={busy}>{t("authFallbackBtn")}</button>
          <button type="button" onClick={() => run({ action: 'activate-page', id: passkeyChallengePage.id })} disabled={busy}>{t("focusPopupBtn")}</button>
          <button type="button" onClick={() => run({ action: 'close-page', id: passkeyChallengePage.id })} disabled={busy}>{t("closePopupBtn")}</button>
        </div>
      )}

      <div
        id="browser-content"
        className={toolsOpen ? undefined : 'browser-tools-hidden'}
        ref={browserContentRef}
        style={{ '--browser-tools-size': `${toolsSize}px` } as CSSProperties}
      >
        <div
          id="browser-preview-panel"
          ref={previewPanelRef}
          className={fixedDeviceSize ? 'device-fixed' : 'device-responsive'}
          style={deviceFrameStyle}
        >
          {showHomePage ? (
            <BrowserHomePage
              topSites={topSites}
              miniAppCliSdkDocsUrl={miniAppCliSdkDocsUrl}
              busy={busy}
              onNavigate={(url) => run({ action: 'navigate', url })}
              workbenchMenu={homeWorkbenchMenu}
            />
          ) : nativeAvailable && !showObscuredNativePreview ? (
            <div
              ref={nativeHostRef}
              // Marks where the native page paints over the DOM, so floating
              // UI such as notification toasts can stay out from under it.
              data-native-view-host=""
              className={`browser-native-frame ${mode}${snapshot?.running ? ' running' : ''}`}
              aria-label={t("nativeBrowserAria")}
            />
          ) : snapshot?.screenshot ? (
            <div
              ref={frameRef}
              className={`browser-frame ${mode}${showObscuredNativePreview ? ' native-overlay-preview' : ''}`}
              tabIndex={showObscuredNativePreview ? -1 : 0}
              aria-hidden={showObscuredNativePreview ? true : undefined}
              onPaste={showObscuredNativePreview ? undefined : handleFramePaste}
              onWheel={showObscuredNativePreview ? undefined : handleFrameWheel}
              onMouseDown={showObscuredNativePreview ? undefined : () => {
                keyboardArmedRef.current = true;
                frameRef.current?.focus({ preventScroll: true });
              }}
              aria-label={t("browserPreviewAria")}
            >
              <img
                ref={imageRef}
                src={snapshot.screenshot}
                alt={t("browserPreviewAria")}
                onClick={showObscuredNativePreview ? undefined : clickPreview}
              />
              {mode === 'inspect' && !showObscuredNativePreview && (
                <div className="browser-selection-layer" aria-hidden="true">
                  {snapshot.contextItems.filter(isBrowserElementContext).map((item, index) => (
                    <SelectionBox
                      key={item.id}
                      item={item}
                      viewport={snapshot.viewport}
                      label={`${index + 1}`}
                    />
                  ))}
                  {snapshot.selected && (
                    <SelectionBox
                      item={snapshot.selected}
                      viewport={snapshot.viewport}
                      label={t("latestSelection")}
                      latest
                    />
                  )}
                </div>
              )}
            </div>
          ) : (
            <div id="browser-empty">
              <div>{t("loadingPreview")}</div>
            </div>
          )}
        </div>

        {toolsOpen && (
          <>
            <div
              className="browser-tools-resizer"
              role="separator"
              aria-orientation="horizontal"
              aria-label={t("resizeToolsAria")}
              title={t("resizeToolsAria")}
              onPointerDown={startToolsResize}
              onDoubleClick={() => {
                setToolsSize(BROWSER_TOOLS_DEFAULT_SIZE);
                saveStoredNumber(BROWSER_TOOLS_SIZE_STORAGE_KEY, BROWSER_TOOLS_DEFAULT_SIZE);
              }}
            />

            <aside id="browser-context-panel">
          {/* Title and actions share the first row; the tabs take the whole
              second row. They used to be stacked in a wrapper beside the
              actions, which left them 383px of the panel's widest 720px — and
              six labelled tabs need 551px, so they wrapped to two rows at every
              size and the group read as split around the action buttons. */}
          <div className="browser-context-header">
              <div className="browser-context-title">{t("toolsTitle")}</div>
              <div className="browser-panel-tabs" role="tablist" aria-label={t("toolsTitle")}>
                <button
                  type="button"
                  className={panel === 'context' ? 'active' : ''}
                  onClick={() => setPanel('context')}
                  title={t("tabContextTitle", { count: contextCount })}
                >
                  <Layers size={13} strokeWidth={2.2} aria-hidden="true" />
                  <span className="tab-label">{t("tabContext")}</span> {contextCount}
                </button>
                <button
                  type="button"
                  className={panel === 'actions' ? 'active' : ''}
                  onClick={() => setPanel('actions')}
                  title={t("tabActionsTitle", { count: actionCount })}
                >
                  <MousePointerClick size={13} strokeWidth={2.2} aria-hidden="true" />
                  <span className="tab-label">{t("tabActions")}</span> {actionCount}
                </button>
                <button
                  type="button"
                  className={panel === 'network' ? 'active' : ''}
                  onClick={() => setPanel('network')}
                  title={t("tabNetworkTitle", { count: networkCount })}
                >
                  <Network size={13} strokeWidth={2.2} aria-hidden="true" />
                  <span className="tab-label">{t("tabNetwork")}</span> {networkCount}
                </button>
                <button
                  type="button"
                  className={panel === 'console' ? 'active' : ''}
                  onClick={() => setPanel('console')}
                  title={t("tabConsoleTitle", { count: consoleCount })}
                >
                  <Terminal size={13} strokeWidth={2.2} aria-hidden="true" />
                  <span className="tab-label">{t("tabConsole")}</span> {consoleCount}
                </button>
                <button
                  type="button"
                  className={panel === 'history' ? 'active' : ''}
                  onClick={() => setPanel('history')}
                  title={t("tabHistoryTitle")}
                >
                  <Clock size={13} strokeWidth={2.2} aria-hidden="true" />
                  <span className="tab-label">{t("tabHistory")}</span>
                </button>
                {extensionsAvailable && (
                  <button
                    type="button"
                    className={panel === 'extensions' ? 'active' : ''}
                    onClick={() => setPanel('extensions')}
                    title={t("tabExtensionsTitle", { count: extensionCount })}
                  >
                    <Puzzle size={13} strokeWidth={2.2} aria-hidden="true" />
                    <span className="tab-label">{t("tabExtensions")}</span> {extensionCount > 0 ? extensionCount : ''}
                  </button>
                )}
              </div>
            <div className="browser-context-actions">
              <button
                className={`browser-light-btn${recordingActive ? ' browser-recording-btn active' : ' browser-recording-btn'}`}
                disabled={busy}
                title={recordingActive ? t("stopRecTitle") : t("startRecTitle")}
                onClick={() => toggleActionRecording()}
              >
                {recordingActive
                  ? <Square size={12} strokeWidth={2.4} aria-hidden="true" />
                  : <CircleDot size={13} strokeWidth={2.3} aria-hidden="true" />}
                {recordingActive ? t("stopRecBtn", { count: recordingActionCount }) : t("startRecBtn")}
              </button>
              {recordingActive && (
                <button
                  className="browser-light-btn"
                  disabled={busy}
                  title={t("cancelRecTitle")}
                  onClick={() => cancelActionRecording()}
                >
                  <X size={13} strokeWidth={2.3} aria-hidden="true" />{t("cancelBtn")}</button>
              )}
              <button
                className="browser-light-btn browser-danger-btn"
                disabled={busy}
                title={t("clearDataTitle")}
                onClick={() => clearBrowserData()}
              >
                <DatabaseZap size={13} strokeWidth={2.2} aria-hidden="true" />{t("clearDataBtn")}</button>
              {panel === 'context' ? (
                <button
                  className="browser-light-btn"
                  disabled={busy || contextCount === 0}
                  onClick={() => run({ action: 'clear-context' })}
                >
                  <Trash2 size={13} strokeWidth={2.2} aria-hidden="true" />{t("clearBtn")}</button>
              ) : panel === 'actions' ? (
                <button
                  className="browser-light-btn"
                  disabled={busy || savedActionCount === 0}
                  title={t('clearSavedActionsTitle')}
                  onClick={() => run({ action: 'clear-saved-action-recordings' })}
                >
                  <Trash2 size={13} strokeWidth={2.2} aria-hidden="true" />{t("clearBtn")}</button>
              ) : panel === 'extensions' ? (
                <div className="browser-add-ext" ref={addExtensionMenuRef}>
                  <button
                    className="browser-light-btn"
                    disabled={extensionsLoading}
                    title={t("addExtTitle")}
                    aria-haspopup="menu"
                    aria-expanded={addExtensionMenuOpen}
                    onClick={() => setAddExtensionMenuOpen((open) => !open)}
                  >
                    {ui('addExtension')}
                  </button>
                  {addExtensionMenuOpen && (
                    <div className="browser-add-ext-menu" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        className="browser-add-ext-item"
                        onClick={() => { setAddExtensionMenuOpen(false); void installExtension(); }}
                      >{t("addExtUnpacked")}</button>
                      <button
                        type="button"
                        role="menuitem"
                        className="browser-add-ext-item"
                        onClick={() => { setAddExtensionMenuOpen(false); void importExtensionFromZip(); }}
                      >{t("addExtZip")}</button>
                      <button
                        type="button"
                        role="menuitem"
                        className="browser-add-ext-item"
                        onClick={() => { setAddExtensionMenuOpen(false); void importExtensionFromCrx(); }}
                      >{t("addExtCrx")}</button>
                      <button
                        type="button"
                        role="menuitem"
                        className="browser-add-ext-item"
                        onClick={() => { setAddExtensionMenuOpen(false); setCwsInputOpen(true); setCwsInputValue(''); }}
                      >{t("addExtCws")}</button>
                    </div>
                  )}
                  {cwsInputOpen && (
                    <div className="browser-cws-input-row">
                      <input
                        autoFocus
                        type="text"
                        className="browser-cws-input"
                        placeholder={t("extUrlPlaceholder")}
                        value={cwsInputValue}
                        onChange={(e) => setCwsInputValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && cwsInputValue.trim()) void importExtensionFromChromeWebStore(cwsInputValue);
                          if (e.key === 'Escape') { setCwsInputOpen(false); setCwsInputValue(''); }
                        }}
                      />
                      <button
                        className="browser-light-btn"
                        disabled={!cwsInputValue.trim()}
                        onClick={() => void importExtensionFromChromeWebStore(cwsInputValue)}
                      >{t("importBtn")}</button>
                      <button
                        className="browser-light-btn"
                        onClick={() => { setCwsInputOpen(false); setCwsInputValue(''); }}
                      >{t("cancelBtn")}</button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="browser-diagnostics-actions">
                  <button
                    className="browser-light-btn"
                    disabled={diagnosticLoading}
                    onClick={() => loadDiagnostics(panel)}
                  >
                    <RefreshCw size={13} strokeWidth={2.2} aria-hidden="true" />
                    {ui('refresh')}
                  </button>
                  <button
                    className="browser-light-btn"
                    disabled={diagnosticLoading}
                    onClick={() => clearDiagnosticsPanel()}
                  >
                    <Trash2 size={13} strokeWidth={2.2} aria-hidden="true" />{t("clearBtn")}</button>
                </div>
              )}
            </div>
          </div>

          {panel === 'network' && (
            <div className="browser-diagnostics-filters">
              <select value={networkMethodFilter} onChange={(e) => setNetworkMethodFilter(e.target.value)}>
                <option value="">{t("networkAllMethods")}</option>
                {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((method) => (
                  <option key={method} value={method}>{method}</option>
                ))}
              </select>
              <select value={networkResourceFilter} onChange={(e) => setNetworkResourceFilter(e.target.value)}>
                <option value="">{t("networkAllTypes")}</option>
                {['document', 'xhr', 'fetch', 'script', 'stylesheet', 'image', 'font', 'other'].map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
              <select value={networkStatusBucket} onChange={(e) => setNetworkStatusBucket(e.target.value as NetworkStatusBucket)}>
                <option value="">{t("networkAllStatuses")}</option>
                <option value="2xx">2xx</option>
                <option value="3xx">3xx</option>
                <option value="4xx">4xx</option>
                <option value="5xx">5xx</option>
                <option value="failed">{t("networkFailed")}</option>
              </select>
              <input
                type="text"
                placeholder={t("networkFilterPlaceholder")}
                value={networkSearch}
                onChange={(e) => setNetworkSearch(e.target.value)}
              />
            </div>
          )}

          {panel === 'console' && (
            <div className="browser-diagnostics-filters">
              {(['', 'log', 'info', 'warning', 'error'] as ConsoleLevelFilter[]).map((level) => (
                <button
                  key={level || 'all'}
                  type="button"
                  className={consoleLevelFilter === level ? 'active' : ''}
                  onClick={() => setConsoleLevelFilter(level)}
                >
                  {level ? level[0].toUpperCase() + level.slice(1) : t("consoleAllLevels")}
                </button>
              ))}
              <input
                type="text"
                placeholder={t("consoleFilterPlaceholder")}
                value={consoleSearch}
                onChange={(e) => setConsoleSearch(e.target.value)}
              />
            </div>
          )}

          {panel === 'history' && (
            <div className="browser-diagnostics-filters">
              <input
                type="text"
                placeholder={t("historySearchPlaceholder")}
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
              />
            </div>
          )}

          {panel === 'context' ? (
            <>
              {snapshot?.selected && (
                <ElementCard
                  label={ui('latestSelection')}
                  item={snapshot.selected}
                  removable={false}
                />
              )}

              <div className="browser-context-list">
                {contextCount === 0 ? (
                  <div className="browser-context-empty">{t("noElementsSelected")}</div>
                ) : (
                  snapshot!.contextItems.map((item) => (
                    <ContextItemCard
                      key={item.id}
                      item={item}
                      onRemove={() => run({ action: 'remove-context', id: item.id })}
                      onPlay={isBrowserElementContext(item) ? undefined : () => playActionRecording(item)}
                      onSave={isBrowserElementContext(item) ? undefined : () => saveActionRecording(item)}
                      saved={!isBrowserElementContext(item) && savedActionIds.has(item.id)}
                      playing={!isBrowserElementContext(item) && replayingRecordingId === item.id}
                      disabled={busy}
                    />
                  ))
                )}
              </div>
            </>
          ) : panel === 'extensions' ? (
            <div className="browser-context-list">
              {extensionsLoading ? (
                <div className="browser-context-empty">{t("loadingExtensions")}</div>
              ) : extensions.length === 0 ? (
                <div className="browser-context-empty">{t("noExtensions")}</div>
              ) : (
                extensions.map((ext) => {
                  const runtime = extensionRuntimeByFolderId.get(ext.id)
                    || (ext.extensionId ? extensionRuntimeByFolderId.get(ext.extensionId) : undefined);
                  return (
                    <ExtensionCard
                      key={ext.id}
                      ext={ext}
                      runtime={runtime}
                      onToggle={(enabled) => handleToggleExtension(ext.id, enabled)}
                      onReload={() => handleReloadExtension(ext.id)}
                      onOpenOptions={runtime?.optionsUrl ? () => void openExtensionOptions(runtime) : undefined}
                      onRemove={() => handleRemoveExtension(ext.id, ext.name)}
                      disabled={extensionsLoading}
                    />
                  );
                })
              )}
            </div>
          ) : panel === 'actions' ? (
            <BrowserActionsPanel
              recordings={actionRecordings}
              savedIds={savedActionIds}
              onSave={saveActionRecording}
              onRemove={async (item) => {
                if (snapshot?.contextItems.some((contextItem) => contextItem.id === item.id)) {
                  await run({ action: 'remove-context', id: item.id });
                }
                if (savedActionIds.has(item.id)) await removeSavedActionRecording(item);
              }}
              onPlay={playActionRecording}
              replayingRecordingId={replayingRecordingId}
              disabled={busy}
            />
          ) : panel === 'network' ? (
            <div className="browser-context-list browser-diagnostics-panel">
              {diagnosticLoading && networkRows.length === 0 ? (
                <div className="browser-context-empty">{t("loadingNetwork")}</div>
              ) : networkRows.length === 0 ? (
                <div className="browser-context-empty">{t("noNetwork")}</div>
              ) : (
                networkRows.map((row) => (
                  <NetworkRequestCard
                    key={row.requestId}
                    row={row}
                    onExpand={() => loadDiagnostics('network')}
                  />
                ))
              )}
            </div>
          ) : panel === 'console' ? (
            <div className="browser-context-list browser-diagnostics-panel" ref={consoleListRef} onScroll={handleConsoleScroll}>
              {diagnosticLoading && consoleEntries.length === 0 ? (
                <div className="browser-context-empty">{t("loadingConsole")}</div>
              ) : consoleEntries.length === 0 ? (
                <div className="browser-context-empty">{t("noConsole")}</div>
              ) : (
                consoleEntries.map((entry) => <ConsoleLogCard key={entry.id} entry={entry} />)
              )}
              {!consoleAtBottom && consoleEntries.length > 0 && (
                <button type="button" className="browser-jump-latest" onClick={scrollConsoleToLatest}>{t("jumpToLatest")}</button>
              )}
            </div>
          ) : (
            <div className="browser-context-list browser-diagnostics-panel">
              {diagnosticLoading && historyEntries.length === 0 ? (
                <div className="browser-context-empty">{t("loadingHistory")}</div>
              ) : historyEntries.length === 0 ? (
                <div className="browser-context-empty">{t("noHistory")}</div>
              ) : (
                historyEntries.map((entry) => (
                  <HistoryEntryCard key={entry.id} entry={entry} onNavigate={(url) => void run({ action: 'navigate', url })} />
                ))
              )}
            </div>
          )}
            </aside>
          </>
        )}
      </div>
    </div>
  );
}

function mergeNetworkEntries(entries: NetworkEventEntry[]): NetworkRequestRow[] {
  const rows = new Map<string, NetworkRequestRow>();
  for (const entry of entries) {
    const key = entry.requestId || entry.id;
    const existing = rows.get(key);
    const row: NetworkRequestRow = existing || {
      requestId: key,
      sequence: entry.sequence,
      timestamp: entry.timestamp,
      method: entry.method || 'GET',
      url: entry.url || '',
      resourceType: entry.resourceType || 'other',
      failed: false,
    };
    if (entry.method) row.method = entry.method;
    if (entry.url) row.url = entry.url;
    if (entry.resourceType) row.resourceType = entry.resourceType;
    if (entry.requestHeaders) row.requestHeaders = entry.requestHeaders;
    if (entry.postDataPreview) row.postDataPreview = entry.postDataPreview;
    if (entry.type === 'response') {
      row.status = entry.status;
      row.statusText = entry.statusText;
      row.responseHeaders = entry.responseHeaders;
      row.sequence = entry.sequence;
      row.timestamp = entry.timestamp;
    }
    if (entry.responseBodyPreview) row.responseBodyPreview = entry.responseBodyPreview;
    if (entry.type === 'failed') {
      row.failed = true;
      row.failureText = entry.failureText;
      row.sequence = entry.sequence;
      row.timestamp = entry.timestamp;
    }
    if (entry.durationMs !== undefined) row.durationMs = entry.durationMs;
    rows.set(key, row);
  }
  return Array.from(rows.values()).sort((a, b) => b.sequence - a.sequence);
}

function networkStatusBucketOf(row: NetworkRequestRow): NetworkStatusBucket {
  if (row.failed) return 'failed';
  if (!row.status) return '';
  if (row.status >= 500) return '5xx';
  if (row.status >= 400) return '4xx';
  if (row.status >= 300) return '3xx';
  if (row.status >= 200) return '2xx';
  return '';
}

function formatDurationMs(ms?: number): string {
  if (!ms && ms !== 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function pageLabel(page: BrowserPageSummary): string {
  const title = page.title.trim();
  if (title) return clipped(title, 28);

  try {
    return new URL(page.url).hostname || 'Page';
  } catch {
    return page.url || 'Page';
  }
}



function waitForBrowserReplay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isBrowserDeviceKey(value: string): value is BrowserDeviceKey {
  return DEVICE_PRESETS.some((preset) => preset.key === value);
}

function scaledRecordedPoint(
  point?: { x: number; y: number },
  recordedViewport?: { width: number; height: number },
  currentViewport?: { width: number; height: number },
): { x: number; y: number } | null {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const width = currentViewport?.width || recordedViewport?.width || 0;
  const height = currentViewport?.height || recordedViewport?.height || 0;
  if (!width || !height) return {
    x: Math.max(0, Math.round(point.x)),
    y: Math.max(0, Math.round(point.y)),
  };

  const scaleX = recordedViewport?.width ? width / recordedViewport.width : 1;
  const scaleY = recordedViewport?.height ? height / recordedViewport.height : 1;
  return {
    x: Math.max(0, Math.min(width, Math.round(point.x * scaleX))),
    y: Math.max(0, Math.min(height, Math.round(point.y * scaleY))),
  };
}

function viewportCenter(viewport?: { width: number; height: number }): { x: number; y: number } {
  return {
    x: Math.round((viewport?.width || 1280) / 2),
    y: Math.round((viewport?.height || 900) / 2),
  };
}

function browserPointFromClient(
  img: HTMLImageElement,
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  const rect = img.getBoundingClientRect();
  if (!rect.width || !rect.height || !img.naturalWidth || !img.naturalHeight) return null;
  const x = Math.round((clientX - rect.left) * (img.naturalWidth / rect.width));
  const y = Math.round((clientY - rect.top) * (img.naturalHeight / rect.height));
  return {
    x: Math.max(0, Math.min(img.naturalWidth, x)),
    y: Math.max(0, Math.min(img.naturalHeight, y)),
  };
}

function normalizeWheelDelta(value: number, deltaMode: number): number {
  if (!Number.isFinite(value)) return 0;
  if (deltaMode === 1) return value * 40;
  if (deltaMode === 2) return value * 700;
  return value;
}

function clampWheelDelta(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-3000, Math.min(3000, value));
}

function browserPressKey(event: BrowserKeyLike): string | null {
  if (event.key === 'Tab' && event.shiftKey) return 'Shift+Tab';

  const allowed = new Set([
    'Backspace',
    'Delete',
    'Enter',
    'Escape',
    'Tab',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End',
    'PageUp',
    'PageDown',
  ]);

  return allowed.has(event.key) ? event.key : null;
}

function isAppTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
    return true;
  }
  return target.isContentEditable || !!target.closest('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]');
}

function resetsKeyboardFocus(action: unknown): boolean {
  return new Set([
    'navigate',
    'start',
    'back',
    'forward',
    'reload',
    'stop',
    'clear-data',
    'activate-page',
    'close-page',
    'new-page',
    'auth-fallback',
  ]).has(String(action || ''));
}

function findNativePasskeyChallenge(snapshot: BrowserSnapshot | null): BrowserPageSummary | null {
  if (!snapshot?.running) return null;
  const currentPage: BrowserPageSummary = {
    id: snapshot.activePageId || 'active',
    url: snapshot.url,
    title: snapshot.title,
    active: true,
  };
  return [currentPage, ...(snapshot.pages || []), ...(snapshot.popups || [])]
    .find((page) => isGooglePasskeyChallengeUrl(page.url)) || null;
}

function isGooglePasskeyChallengeUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.hostname === 'accounts.google.com' && /\/signin\/challenge\/pk\b/.test(url.pathname);
  } catch {
    return false;
  }
}

function isBrowserElementContext(item: BrowserContextItem): item is BrowserElementContext {
  return item.kind !== 'action-recording';
}

function SelectionBox({
  item,
  viewport,
  label,
  latest = false,
}: {
  item: BrowserElementContext;
  viewport: BrowserSnapshot['viewport'];
  label: string;
  latest?: boolean;
}) {
  const t = useTranslations('browser');

  const style = {
    left: `${(item.rect.x / viewport.width) * 100}%`,
    top: `${(item.rect.y / viewport.height) * 100}%`,
    width: `${(item.rect.width / viewport.width) * 100}%`,
    height: `${(item.rect.height / viewport.height) * 100}%`,
  };

  return (
    <div className={`browser-selection-box${latest ? ' latest' : ''}`} style={style}>
      <span>{label}</span>
    </div>
  );
}

function ElementCard({
  item,
  label,
  removable = true,
  onRemove,
}: {
  item: BrowserElementContext;
  label?: string;
  removable?: boolean;
  onRemove?: () => void;
}) {
  const t = useTranslations('browser');

  return (
    <div className="browser-element-card">
      <div className="browser-element-top">
        <div>
          {label && <div className="browser-element-label">{label}</div>}
          <div className="browser-element-tag">{item.tagName}</div>
        </div>
        {removable && (
          <button type="button" className="browser-remove" onClick={onRemove} aria-label={t("removeContextAria")}>
            <X size={12} strokeWidth={2.4} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="browser-element-selector">{item.selector}</div>
      {item.text && <div className="browser-element-text">{item.text}</div>}
      <div className="browser-element-meta">
        {Math.round(item.rect.width)}×{Math.round(item.rect.height)} at {Math.round(item.rect.x)},{Math.round(item.rect.y)}
      </div>
    </div>
  );
}

function ContextItemCard({
  item,
  onRemove,
  onPlay,
  onSave,
  saved = false,
  playing = false,
  disabled = false,
}: {
  item: BrowserContextItem;
  onRemove?: () => void;
  onPlay?: () => void;
  onSave?: () => void;
  saved?: boolean;
  playing?: boolean;
  disabled?: boolean;
}) {
  const t = useTranslations('browser');

  if (isBrowserElementContext(item)) {
    return <ElementCard item={item} onRemove={onRemove} />;
  }
  return (
    <ActionRecordingCard
      item={item}
      onRemove={onRemove}
      onPlay={onPlay}
      onSave={onSave}
      saved={saved}
      playing={playing}
      disabled={disabled}
    />
  );
}

function NetworkRequestCard({
  row,
  onExpand,
}: {
  row: NetworkRequestRow;
  onExpand: () => void | Promise<void>;
}) {
  const t = useTranslations('browser');

  const [expanded, setExpanded] = useState(false);
  const bucket = networkStatusBucketOf(row);
  const statusLabel = row.failed ? 'Failed' : row.status ? `${row.status}${row.statusText ? ` ${row.statusText}` : ''}` : '—';

  const toggleExpanded = () => {
    const next = !expanded;
    setExpanded(next);
    if (next) void onExpand();
  };

  return (
    <div className={`network-request-card${bucket ? ` status-${bucket}` : ''}`}>
      <button
        type="button"
        className="network-request-row"
        onClick={toggleExpanded}
        aria-expanded={expanded}
      >
        {expanded ? <ChevronDown size={13} strokeWidth={2.3} aria-hidden="true" className="network-request-chevron" />
          : <ChevronRight size={13} strokeWidth={2.3} aria-hidden="true" className="network-request-chevron" />}
        <span className="network-request-method">{row.method}</span>
        <span className="network-request-url" title={row.url}>{row.url}</span>
        <span className="network-request-resource">{row.resourceType}</span>
        <span className="network-request-status">{statusLabel}</span>
        <span className="network-request-time">{formatDurationMs(row.durationMs)}</span>
      </button>
      {expanded && (
        <div className="network-request-detail">
          <div className="network-detail-block">
            <div className="network-detail-label">{t("networkDetailPayload")}</div>
            <pre className={row.postDataPreview ? undefined : 'network-detail-empty'}>
              {row.postDataPreview ? formatDiagnosticPreview(row.postDataPreview) : 'No request payload captured.'}
            </pre>
          </div>
          <div className="network-detail-block">
            <div className="network-detail-label">{t("networkDetailResponse")}</div>
            <pre className={row.responseBodyPreview ? undefined : 'network-detail-empty'}>
              {row.responseBodyPreview ? formatDiagnosticPreview(row.responseBodyPreview) : 'No response body captured.'}
            </pre>
          </div>
          {row.requestHeaders && Object.keys(row.requestHeaders).length > 0 && (
            <div className="network-detail-block">
              <div className="network-detail-label">{t("networkDetailRequestHeaders")}</div>
              <pre>{Object.entries(row.requestHeaders).map(([k, v]) => `${k}: ${v}`).join('\n')}</pre>
            </div>
          )}
          {row.responseHeaders && Object.keys(row.responseHeaders).length > 0 && (
            <div className="network-detail-block">
              <div className="network-detail-label">{t("networkDetailResponseHeaders")}</div>
              <pre>{Object.entries(row.responseHeaders).map(([k, v]) => `${k}: ${v}`).join('\n')}</pre>
            </div>
          )}
          {row.failureText && (
            <div className="network-detail-block">
              <div className="network-detail-label">{t("networkDetailFailure")}</div>
              <pre>{row.failureText}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function formatDiagnosticPreview(value: string): string {
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}

const CONSOLE_LEVEL_ICON: Record<string, typeof Info> = {
  error: CircleAlert,
  pageerror: CircleAlert,
  warning: TriangleAlert,
  info: Info,
  debug: Bug,
};

function consoleLevelClass(type: string): string {
  if (type === 'error' || type === 'pageerror') return 'level-error';
  if (type === 'warning') return 'level-warning';
  if (type === 'info') return 'level-info';
  if (type === 'debug') return 'level-debug';
  return 'level-log';
}

function ConsoleLogCard({ entry }: { entry: ConsoleEventEntry }) {
  const t = useTranslations('browser');

  const Icon = CONSOLE_LEVEL_ICON[entry.type] || Info;
  const location = entry.location?.url
    ? `${clipped(entry.location.url, 40)}${entry.location.lineNumber !== undefined ? `:${entry.location.lineNumber}` : ''}`
    : null;

  return (
    <div className={`console-log-card ${consoleLevelClass(entry.type)}`}>
      <Icon size={13} strokeWidth={2.3} aria-hidden="true" className="console-log-icon" />
      <div className="console-log-body">
        <pre className="console-log-text">{entry.text}</pre>
        {location && <div className="console-log-location">{location}</div>}
      </div>
      <div className="console-log-time" title={entry.timestamp}>{formatShortDateTime(entry.timestamp)}</div>
    </div>
  );
}

function BrowserHomePage({
  topSites,
  miniAppCliSdkDocsUrl,
  busy,
  onNavigate,
  workbenchMenu,
}: {
  topSites: TopSite[];
  miniAppCliSdkDocsUrl: string;
  busy: boolean;
  onNavigate: (url: string) => void;
  workbenchMenu?: ReactNode;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('browser');

  const [value, setValue] = useState('');

  return (
    <div id="browser-home-page">
      <div className="browser-home-content">
        <form
          className="browser-home-search"
          onSubmit={(event) => {
            event.preventDefault();
            if (value.trim()) onNavigate(value.trim());
          }}
        >
          <input
            autoFocus
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={t("homeSearchPlaceholder")}
            disabled={busy}
          />
          <button type="submit" disabled={busy || !value.trim()}>{ui('go')}</button>
        </form>
        <section className="browser-home-history" aria-label={t("tabHistory")}>
          <h2 className="browser-home-section-title">{t("tabHistory")}</h2>
          {miniAppCliSdkDocsUrl || topSites.length > 0 ? (
            <div className="browser-home-tiles">
              {miniAppCliSdkDocsUrl ? (
                <button
                  type="button"
                  className="browser-home-tile"
                  onClick={() => onNavigate(miniAppCliSdkDocsUrl)}
                  title={miniAppCliSdkDocsUrl}
                >
                  <FileCode2 size={18} strokeWidth={2} aria-hidden="true" />
                  <div className="browser-home-tile-title">{t("miniAppCliSdkDocs")}</div>
                  <div className="browser-home-tile-host">{t("localDocs")}</div>
                </button>
              ) : null}
              {topSites.filter((site) => site.url !== miniAppCliSdkDocsUrl).map((site) => {
                let hostname = site.origin;
                try {
                  hostname = new URL(site.origin).hostname || site.origin;
                } catch { /* keep raw origin */ }
                return (
                  <button
                    key={site.origin}
                    type="button"
                    className="browser-home-tile"
                    onClick={() => onNavigate(site.url || site.origin)}
                    title={site.url || site.origin}
                  >
                    <Globe size={18} strokeWidth={2} aria-hidden="true" />
                    <div className="browser-home-tile-title">{clipped(site.title || hostname, 20)}</div>
                    <div className="browser-home-tile-host">{hostname}</div>
                  </button>
                );
              })}
            </div>
          ) : <p className="browser-home-empty-history">{t("noHistory")}</p>}
        </section>
        {workbenchMenu ? <div className="browser-home-workbench">{workbenchMenu}</div> : null}
      </div>
    </div>
  );
}

function HistoryEntryCard({ entry, onNavigate }: { entry: HistoryEntry; onNavigate: (url: string) => void }) {
  const t = useTranslations('browser');

  let hostname = entry.url;
  try {
    hostname = new URL(entry.url).hostname || entry.url;
  } catch { /* keep raw url */ }

  return (
    <button type="button" className="history-entry-card" onClick={() => onNavigate(entry.url)}>
      <Globe size={13} strokeWidth={2.2} aria-hidden="true" className="history-entry-icon" />
      <div className="history-entry-body">
        <div className="history-entry-title">{entry.title || hostname}</div>
        <div className="history-entry-url">{entry.url}</div>
      </div>
      <div className="history-entry-time" title={entry.visitedAt}>{formatShortDateTime(entry.visitedAt)}</div>
    </button>
  );
}

function ExtensionCard({
  ext,
  onToggle,
  onReload,
  onRemove,
  onOpenOptions,
  runtime,
  disabled,
}: {
  ext: BrowserExtensionInfo;
  onToggle: (enabled: boolean) => void;
  onReload: () => void;
  onRemove: () => void;
  onOpenOptions?: () => void;
  runtime?: BrowserExtensionRuntimeInfo;
  disabled: boolean;
}) {
  const t = useTranslations('browser');

  return (
    <div className="browser-element-card">
      <div className="browser-element-top">
        <div>
          <div className="browser-element-label">{ext.name}</div>
          <div className="browser-element-tag">v{ext.version}</div>
        </div>
        <div className="browser-card-actions">
          {onOpenOptions && runtime?.optionsUrl && (
            <button
              type="button"
              className="browser-light-btn"
              onClick={onOpenOptions}
              disabled={disabled}
              title={t("openExtOptionsTitle")}
            >{t("openExtOptionsBtn")}</button>
          )}
          <button
            type="button"
            className="browser-light-btn"
            onClick={onReload}
            disabled={disabled}
            title={ext.compatibility?.status === "blocked" ? t("reloadExtBlockedTitle") : t("reloadExtTitle")}
          >{t("reloadBtn")}</button>
          <label className="browser-check" title={ext.enabled ? t("disableExtTitle") : t("enableExtTitle")}>
            <input
              type="checkbox"
              checked={ext.enabled}
              disabled={disabled}
              onChange={(event) => onToggle(event.target.checked)}
            />
          </label>
          <button
            type="button"
            className="browser-remove"
            onClick={onRemove}
            disabled={disabled}
            aria-label={t("removeExtAria", { name: ext.name })}
          >
            ×
          </button>
        </div>
      </div>
      {ext.description && <div className="browser-element-text">{ext.description}</div>}
      <div className="browser-element-meta">
        {ext.loaded ? t("extActive") : t("extInactive")} · {ext.id}
        {ext.source ? ` · ${ext.source}` : ''}
      </div>
    </div>
  );
}

function ExtensionIconButton({
  ext,
  onOpen,
  onContextMenu,
}: {
  ext: BrowserExtensionRuntimeInfo;
  onOpen: (iconRect: BrowserExtensionIconRect) => void;
  onContextMenu: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const t = useTranslations('browser');

  const handleOpen = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const iconRect: BrowserExtensionIconRect = {
      x: Math.round(window.screenX + rect.left),
      y: Math.round(window.screenY + rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
    onOpen(iconRect);
  };

  return (
    <button
      type="button"
      className="browser-ext-icon-btn"
      title={ext.name}
      aria-label={t("openExtAria", { name: ext.name })}
      onClick={handleOpen}
      onContextMenu={onContextMenu}
    >
      {ext.iconUrl ? (
        <img src={ext.iconUrl} alt="" aria-hidden="true" />
      ) : (
        <span className="browser-ext-icon-placeholder">🧩</span>
      )}
      {!!ext.badgeText && (
        <span
          className="browser-ext-badge"
          style={ext.badgeColor ? { background: ext.badgeColor } : undefined}
        >
          {String(ext.badgeText).slice(0, 4)}
        </span>
      )}
    </button>
  );
}
