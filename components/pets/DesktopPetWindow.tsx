'use client';

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Cpu } from 'lucide-react';
import ClaudeMark from '@/assets/claude-color.svg';
import { CodexMark, GeminiMark, GrokMark, KimiMark, MetaMark } from '@/components/BrandMarks';
import {
  PET_ACTIVITY_FRAMES,
  petFrameBackgroundPosition,
  petLookFrame,
  type PetFrame,
} from '@/lib/pets/animation';
import {
  getDesktopPetWindowBridge,
  type DesktopPetRunningState,
  type DesktopPetCursorPoint,
  type DesktopPetWindowState,
} from '@/lib/pets/types';
import type { EngineKind } from '@/lib/engines/types';
import { useTranslations } from 'next-intl';

const FALLBACK_STATE: DesktopPetWindowState = {
  activity: 'idle',
  followPointer: true,
  size: 'medium',
  runningTasks: [],
  spriteVersionNumber: 2,
  spritesheetUrl: '/pets/cortex-orbit/spritesheet.webp',
};

const PET_SPRITE_HEIGHTS = { small: 130, medium: 182, large: 234 } as const;
const MAX_VISIBLE_RUNNING_TASKS = 4;

const PROVIDER_LABELS: Record<EngineKind, string> = {
  claude: 'Claude',
  codex: 'Codex',
  meta: 'Meta',
  local: 'Local',
  antigravity: 'Antigravity',
  grok: 'Grok',
  kimi: 'Kimi',
};


function ProviderMark({ provider }: { provider: EngineKind }) {
  if (provider === 'claude') return <ClaudeMark width={16} height={16} aria-hidden="true" />;
  if (provider === 'codex') return <CodexMark size={16} />;
  if (provider === 'meta') return <MetaMark size={18} />;
  if (provider === 'antigravity') return <GeminiMark size={16} />;
  if (provider === 'grok') return <GrokMark size={16} />;
  if (provider === 'kimi') return <KimiMark size={16} />;
  return <Cpu size={15} strokeWidth={2.2} aria-hidden="true" />;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  return reduced;
}

export default function DesktopPetWindow() {
  const t = useTranslations('pets');
  const [petState, setPetState] = useState(FALLBACK_STATE);
  const [cursor, setCursor] = useState<DesktopPetCursorPoint | null>(null);
  const [frameIndex, setFrameIndex] = useState(0);
  const reducedMotion = useReducedMotion();
  const ignoreMouseRef = useRef(true);
  const activePointerRef = useRef<{
    id: number;
    begin: Promise<{ started: boolean }>;
  } | null>(null);

  useEffect(() => {
    const bridge = getDesktopPetWindowBridge();
    if (!bridge) return;

    let mounted = true;
    void bridge.ready().then((state) => {
      if (mounted) setPetState(state);
    }).catch(() => undefined);
    const unsubscribeState = bridge.onState((state) => {
      if (mounted) setPetState(state);
    });
    const unsubscribeCursor = bridge.onCursor((point) => {
      if (!mounted) return;
      setCursor(point);
      const hovered = point.inside ? document.elementFromPoint(point.x, point.y) : null;
      const nextIgnore = !hovered?.closest('[data-pet-hit-region]');
      if (ignoreMouseRef.current !== nextIgnore) {
        ignoreMouseRef.current = nextIgnore;
        void bridge.setIgnoreMouse(nextIgnore).catch(() => undefined);
      }
    });

    return () => {
      mounted = false;
      unsubscribeState();
      unsubscribeCursor();
      const activePointer = activePointerRef.current;
      activePointerRef.current = null;
      if (activePointer) {
        void activePointer.begin
          .then(({ started }) => (started ? bridge.endDrag() : undefined))
          .catch(() => undefined);
      }
    };
  }, []);

  useEffect(() => {
    setFrameIndex(0);
  }, [petState.activity]);

  const activityFrames = PET_ACTIVITY_FRAMES[petState.activity];
  useEffect(() => {
    if (reducedMotion || activityFrames.length <= 1) return;
    const frame = activityFrames[frameIndex % activityFrames.length];
    const timer = window.setTimeout(
      () => setFrameIndex((current) => (current + 1) % activityFrames.length),
      frame.durationMs,
    );
    return () => window.clearTimeout(timer);
  }, [activityFrames, frameIndex, reducedMotion]);

  const frame = useMemo<PetFrame>(() => {
    if (
      petState.activity === 'idle'
      && petState.followPointer
      && !reducedMotion
      && cursor
    ) {
      const look = petLookFrame(window.innerWidth, PET_SPRITE_HEIGHTS[petState.size], cursor);
      if (look) return look;
    }
    return activityFrames[reducedMotion ? 0 : frameIndex % activityFrames.length];
  }, [activityFrames, cursor, frameIndex, petState.activity, petState.followPointer, reducedMotion]);

  const hasPetHitRegion = (target: EventTarget | null) => target instanceof Element
    && !!target.closest('[data-pet-hit-region]');

  const handlePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    // Control-click opens the native context menu on macOS, not the workspace.
    if (!event.isPrimary || event.button !== 0 || event.ctrlKey || !hasPetHitRegion(event.target)) return;
    const bridge = getDesktopPetWindowBridge();
    if (!bridge) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    activePointerRef.current = {
      id: event.pointerId,
      begin: bridge.beginDrag().catch(() => ({ started: false })),
    };
  };

  const finishPointer = (event: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const active = activePointerRef.current;
    if (!active || active.id !== event.pointerId) return;
    activePointerRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    const bridge = getDesktopPetWindowBridge();
    if (!bridge) return;
    void active.begin
      .then(({ started }) => (started ? bridge.endDrag() : { moved: true }))
      .then(({ moved }) => {
        if (!cancelled && !moved) return bridge.openMainWindow();
        return undefined;
      })
      .catch(() => undefined);
  };

  return (
    <main
      className="desktop-pet-window"
      data-pet-window
      data-activity={petState.activity}
      data-size={petState.size}
      aria-hidden="true"
      onPointerDown={handlePointerDown}
      onPointerUp={(event) => finishPointer(event, false)}
      onPointerCancel={(event) => finishPointer(event, true)}
    >
      <div className="desktop-pet-stage" data-pet-hit-region>
        <div
          className="desktop-pet-sprite"
          style={{
            backgroundImage: `url("${petState.spritesheetUrl}")`,
            backgroundPosition: petFrameBackgroundPosition(frame),
          }}
        />
      </div>
      {petState.runningTasks.length > 0 && (
        <section className="desktop-pet-running" data-pet-hit-region>
          <header className="desktop-pet-running-header">
            <span className="desktop-pet-running-pulse" />
            <span>{t('runningHeader')}</span>
            <span className="desktop-pet-running-count">{petState.runningTasks.length}</span>
          </header>
          <div className="desktop-pet-running-list">
            {petState.runningTasks.slice(0, MAX_VISIBLE_RUNNING_TASKS).map((task) => (
              <div className="desktop-pet-running-row" data-provider={task.provider} key={task.id}>
                <span className="desktop-pet-provider-mark">
                  <ProviderMark provider={task.provider} />
                </span>
                <span className="desktop-pet-running-copy">
                  <span className="desktop-pet-running-label">{task.label}</span>
                  <span className="desktop-pet-running-state">
                    {PROVIDER_LABELS[task.provider]} · {t(`state${task.state.charAt(0).toUpperCase() + task.state.slice(1)}`)}
                  </span>
                </span>
                <span className="desktop-pet-row-spinner" data-state={task.state} />
              </div>
            ))}
          </div>
          {petState.runningTasks.length > MAX_VISIBLE_RUNNING_TASKS && (
            <div className="desktop-pet-running-more">
              {t('runningCount', { count: petState.runningTasks.length - MAX_VISIBLE_RUNNING_TASKS })}
            </div>
          )}
        </section>
      )}
    </main>
  );
}
