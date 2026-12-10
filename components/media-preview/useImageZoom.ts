'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { useImagePan } from './useImagePan';

export const MEDIA_ZOOM_MIN = 50;
export const MEDIA_ZOOM_MAX = 300;
export const MEDIA_ZOOM_STEP = 25;
const DOUBLE_CLICK_ZOOM = 200;

interface PointAnchor {
  imageX: number;
  imageY: number;
  targetX?: number;
  targetY?: number;
}

interface FittedSize {
  width: number;
  height: number;
}

interface ImageZoomState {
  zoomPercent: number;
  fittedSize: FittedSize | null;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function relativePoint(position: number, start: number, size: number): number {
  return size > 0 ? clamp((position - start) / size, 0, 1) : 0.5;
}

export function useImageZoom({ active, identity }: { active: boolean; identity?: string }) {
  // Keep scale and its fitted baseline in one state update. Native wheel
  // listeners are not guaranteed to receive React event batching; two updates
  // briefly rendered `fittedSize + 100%`, whose layout effect cleared the
  // pending gesture anchor before the new scale rendered.
  const [{ zoomPercent, fittedSize }, setZoomState] = useState<ImageZoomState>({
    zoomPercent: 100,
    fittedSize: null,
  });
  const [pannable, setPannable] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const zoomRef = useRef(100);
  const fittedSizeRef = useRef<FittedSize | null>(null);
  const pendingAnchorRef = useRef<PointAnchor | null>(null);
  const pan = useImagePan({ enabled: pannable, viewportRef });

  const measureFittedSize = useCallback((): FittedSize | null => {
    if (fittedSizeRef.current) return fittedSizeRef.current;
    const image = imageRef.current;
    if (!image) return null;
    const rect = image.getBoundingClientRect();
    const scale = zoomRef.current / 100;
    if (rect.width <= 0 || rect.height <= 0 || scale <= 0) return null;
    const next = { width: rect.width / scale, height: rect.height / scale };
    fittedSizeRef.current = next;
    return next;
  }, []);

  const anchorAtViewportCenter = useCallback((): PointAnchor => {
    const viewport = viewportRef.current;
    const image = imageRef.current;
    if (!viewport || !image) return { imageX: 0.5, imageY: 0.5 };
    const viewportRect = viewport.getBoundingClientRect();
    const imageRect = image.getBoundingClientRect();
    return {
      imageX: relativePoint(
        viewportRect.left + viewport.clientLeft + viewport.clientWidth / 2,
        imageRect.left,
        imageRect.width,
      ),
      imageY: relativePoint(
        viewportRect.top + viewport.clientTop + viewport.clientHeight / 2,
        imageRect.top,
        imageRect.height,
      ),
    };
  }, []);

  const applyZoom = useCallback((requestedZoom: number, anchor: PointAnchor) => {
    const nextZoom = clamp(requestedZoom, MEDIA_ZOOM_MIN, MEDIA_ZOOM_MAX);
    if (Math.abs(nextZoom - zoomRef.current) < 0.01) return;
    const measured = nextZoom !== 100 ? measureFittedSize() : null;
    if (nextZoom !== 100 && !measured) return;

    pendingAnchorRef.current = nextZoom === 100 ? null : anchor;
    zoomRef.current = nextZoom;
    if (nextZoom <= 100) {
      pan.stopDragging();
      setPannable(false);
    }
    if (nextZoom === 100) {
      fittedSizeRef.current = null;
    }
    setZoomState({ zoomPercent: nextZoom, fittedSize: nextZoom === 100 ? null : measured });
  }, [measureFittedSize, pan.stopDragging]);

  const reset = useCallback(() => {
    pan.stopDragging();
    zoomRef.current = 100;
    fittedSizeRef.current = null;
    pendingAnchorRef.current = null;
    setZoomState({ zoomPercent: 100, fittedSize: null });
    setPannable(false);
    const viewport = viewportRef.current;
    if (viewport) {
      viewport.scrollLeft = 0;
      viewport.scrollTop = 0;
    }
  }, [pan.stopDragging]);

  useEffect(() => reset(), [identity, reset]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !active) return;
    if (zoomPercent <= 100) {
      pendingAnchorRef.current = null;
      setPannable(false);
      viewport.scrollLeft = 0;
      viewport.scrollTop = 0;
      return;
    }

    // useLayoutEffect already runs after the scaled DOM has been committed and
    // before paint. Applying the anchor here is deterministic even when a
    // hidden/minimized Electron window throttles requestAnimationFrame.
    const image = imageRef.current;
    const anchor = pendingAnchorRef.current;
    if (!image) return;
    setPannable(
      active
        && zoomRef.current > 100
        && (viewport.scrollWidth > viewport.clientWidth
          || viewport.scrollHeight > viewport.clientHeight),
    );
    if (!anchor) return;
    pendingAnchorRef.current = null;
    const imageRect = image.getBoundingClientRect();
    const viewportRect = viewport.getBoundingClientRect();
    const contentPointX = viewport.scrollLeft
      + imageRect.left - viewportRect.left - viewport.clientLeft
      + anchor.imageX * imageRect.width;
    const contentPointY = viewport.scrollTop
      + imageRect.top - viewportRect.top - viewport.clientTop
      + anchor.imageY * imageRect.height;
    const targetX = anchor.targetX ?? viewport.clientWidth / 2;
    const targetY = anchor.targetY ?? viewport.clientHeight / 2;
    viewport.scrollLeft = clamp(
      contentPointX - targetX,
      0,
      Math.max(0, viewport.scrollWidth - viewport.clientWidth),
    );
    viewport.scrollTop = clamp(
      contentPointY - targetY,
      0,
      Math.max(0, viewport.scrollHeight - viewport.clientHeight),
    );
  }, [active, fittedSize, zoomPercent]);

  useEffect(() => {
    const refresh = () => {
      const viewport = viewportRef.current;
      setPannable(!!viewport
        && active
        && zoomRef.current > 100
        && (viewport.scrollWidth > viewport.clientWidth || viewport.scrollHeight > viewport.clientHeight));
    };
    window.addEventListener('resize', refresh);
    return () => window.removeEventListener('resize', refresh);
  }, [active]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !active) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
      const image = imageRef.current;
      const currentViewport = viewportRef.current;
      if (!image || !currentViewport) return;
      const imageRect = image.getBoundingClientRect();
      const viewportRect = currentViewport.getBoundingClientRect();
      const exponent = clamp(-event.deltaY * 0.01, -0.25, 0.25);
      const nextZoom = Math.round(zoomRef.current * Math.exp(exponent) * 10) / 10;
      applyZoom(nextZoom, {
        imageX: relativePoint(event.clientX, imageRect.left, imageRect.width),
        imageY: relativePoint(event.clientY, imageRect.top, imageRect.height),
        targetX: clamp(event.clientX - viewportRect.left - currentViewport.clientLeft, 0, currentViewport.clientWidth),
        targetY: clamp(event.clientY - viewportRect.top - currentViewport.clientTop, 0, currentViewport.clientHeight),
      });
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [active, applyZoom]);

  const onDoubleClick = (event: ReactMouseEvent<HTMLImageElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (pan.shouldSuppressDoubleClick()) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const currentZoom = zoomRef.current;
    applyZoom(Math.abs(currentZoom - 100) < 0.01 ? DOUBLE_CLICK_ZOOM : 100, {
      imageX: relativePoint(event.clientX, rect.left, rect.width),
      imageY: relativePoint(event.clientY, rect.top, rect.height),
    });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLImageElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    const currentZoom = zoomRef.current;
    applyZoom(
      Math.abs(currentZoom - 100) < 0.01 ? DOUBLE_CLICK_ZOOM : 100,
      { imageX: 0.5, imageY: 0.5 },
    );
  };

  const roundedZoom = Math.round(zoomPercent);
  const scaled = Math.abs(zoomPercent - 100) >= 0.01 && fittedSize !== null;
  const imageStyle: CSSProperties = scaled ? {
    width: fittedSize.width * (zoomPercent / 100),
    height: fittedSize.height * (zoomPercent / 100),
    maxWidth: 'none',
    maxHeight: 'none',
  } : {};

  return {
    viewportRef,
    imageRef,
    zoomPercent,
    roundedZoom,
    scaled,
    pannable,
    dragging: pan.dragging,
    imageStyle,
    canZoomOut: active && zoomPercent > MEDIA_ZOOM_MIN,
    canZoomIn: active && zoomPercent < MEDIA_ZOOM_MAX,
    zoomOut: () => applyZoom(zoomRef.current - MEDIA_ZOOM_STEP, anchorAtViewportCenter()),
    zoomIn: () => applyZoom(zoomRef.current + MEDIA_ZOOM_STEP, anchorAtViewportCenter()),
    resetZoom: () => applyZoom(100, anchorAtViewportCenter()),
    onDoubleClick,
    onKeyDown,
    dragHandlers: pan.dragHandlers,
  };
}
