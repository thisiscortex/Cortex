'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useImagePan } from '@/components/media-preview/useImagePan';

const MIN_ZOOM = 50;
const MAX_ZOOM = 300;
const ZOOM_STEP = 25;

interface PointAnchor {
  diagramX: number;
  diagramY: number;
  targetX?: number;
  targetY?: number;
}

interface DiagramSize {
  width: number;
  height: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function relativePoint(position: number, start: number, size: number): number {
  return size > 0 ? clamp((position - start) / size, 0, 1) : 0.5;
}

export function useMermaidZoom({ active, identity }: { active: boolean; identity: string }) {
  const [{ zoomPercent, baseSize }, setZoomState] = useState<{
    zoomPercent: number;
    baseSize: DiagramSize | null;
  }>({ zoomPercent: 100, baseSize: null });
  const [pannable, setPannable] = useState(false);
  const [panPosition, setPanPosition] = useState({ x: 0, y: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const diagramRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(100);
  const baseSizeRef = useRef<DiagramSize | null>(null);
  const pendingAnchorRef = useRef<PointAnchor | null>(null);
  const pan = useImagePan({ enabled: pannable, viewportRef });

  const syncPanPosition = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const next = { x: viewport.scrollLeft, y: viewport.scrollTop };
    setPanPosition((previous) => previous.x === next.x && previous.y === next.y ? previous : next);
  }, []);

  const measureBaseSize = useCallback((): DiagramSize | null => {
    if (baseSizeRef.current) return baseSizeRef.current;
    const diagram = diagramRef.current;
    if (!diagram) return null;
    const rect = diagram.getBoundingClientRect();
    const scale = zoomRef.current / 100;
    if (rect.width <= 0 || rect.height <= 0 || scale <= 0) return null;
    const measured = { width: rect.width / scale, height: rect.height / scale };
    baseSizeRef.current = measured;
    return measured;
  }, []);

  const anchorAtViewportCenter = useCallback((): PointAnchor => {
    const viewport = viewportRef.current;
    const diagram = diagramRef.current;
    if (!viewport || !diagram) return { diagramX: 0.5, diagramY: 0.5 };
    const viewportRect = viewport.getBoundingClientRect();
    const diagramRect = diagram.getBoundingClientRect();
    return {
      diagramX: relativePoint(
        viewportRect.left + viewport.clientLeft + viewport.clientWidth / 2,
        diagramRect.left,
        diagramRect.width,
      ),
      diagramY: relativePoint(
        viewportRect.top + viewport.clientTop + viewport.clientHeight / 2,
        diagramRect.top,
        diagramRect.height,
      ),
    };
  }, []);

  const applyZoom = useCallback((requestedZoom: number, anchor: PointAnchor) => {
    const nextZoom = clamp(requestedZoom, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(nextZoom - zoomRef.current) < 0.01) return;
    const measured = nextZoom !== 100 ? measureBaseSize() : null;
    if (nextZoom !== 100 && !measured) return;
    pendingAnchorRef.current = nextZoom === 100 ? null : anchor;
    zoomRef.current = nextZoom;
    if (nextZoom <= 100) {
      pan.stopDragging();
      setPannable(false);
    }
    if (nextZoom === 100) baseSizeRef.current = null;
    setZoomState({ zoomPercent: nextZoom, baseSize: nextZoom === 100 ? null : measured });
  }, [measureBaseSize, pan.stopDragging]);

  const reset = useCallback(() => {
    pan.stopDragging();
    zoomRef.current = 100;
    baseSizeRef.current = null;
    pendingAnchorRef.current = null;
    setZoomState({ zoomPercent: 100, baseSize: null });
    setPannable(false);
    setPanPosition({ x: 0, y: 0 });
    const viewport = viewportRef.current;
    if (viewport) {
      viewport.scrollLeft = 0;
      viewport.scrollTop = 0;
    }
  }, [pan.stopDragging]);

  useEffect(() => reset(), [identity, reset]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const diagram = diagramRef.current;
    if (!viewport || !diagram || !active) return;
    if (zoomPercent <= 100) {
      pendingAnchorRef.current = null;
      setPannable(false);
      viewport.scrollLeft = 0;
      viewport.scrollTop = 0;
      syncPanPosition();
      return;
    }
    setPannable(viewport.scrollWidth > viewport.clientWidth || viewport.scrollHeight > viewport.clientHeight);
    const anchor = pendingAnchorRef.current;
    if (!anchor) {
      syncPanPosition();
      return;
    }
    pendingAnchorRef.current = null;
    const diagramRect = diagram.getBoundingClientRect();
    const viewportRect = viewport.getBoundingClientRect();
    const contentPointX = viewport.scrollLeft
      + diagramRect.left - viewportRect.left - viewport.clientLeft
      + anchor.diagramX * diagramRect.width;
    const contentPointY = viewport.scrollTop
      + diagramRect.top - viewportRect.top - viewport.clientTop
      + anchor.diagramY * diagramRect.height;
    viewport.scrollLeft = clamp(
      contentPointX - (anchor.targetX ?? viewport.clientWidth / 2),
      0,
      Math.max(0, viewport.scrollWidth - viewport.clientWidth),
    );
    viewport.scrollTop = clamp(
      contentPointY - (anchor.targetY ?? viewport.clientHeight / 2),
      0,
      Math.max(0, viewport.scrollHeight - viewport.clientHeight),
    );
    syncPanPosition();
  }, [active, baseSize, syncPanPosition, zoomPercent]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !active) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
      const diagram = diagramRef.current;
      if (!diagram) return;
      const diagramRect = diagram.getBoundingClientRect();
      const viewportRect = viewport.getBoundingClientRect();
      const exponent = clamp(-event.deltaY * 0.01, -0.25, 0.25);
      const nextZoom = Math.round(zoomRef.current * Math.exp(exponent) * 10) / 10;
      applyZoom(nextZoom, {
        diagramX: relativePoint(event.clientX, diagramRect.left, diagramRect.width),
        diagramY: relativePoint(event.clientY, diagramRect.top, diagramRect.height),
        targetX: clamp(event.clientX - viewportRect.left - viewport.clientLeft, 0, viewport.clientWidth),
        targetY: clamp(event.clientY - viewportRect.top - viewport.clientTop, 0, viewport.clientHeight),
      });
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [active, applyZoom]);

  const dragHandlers = {
    onPointerDown: pan.dragHandlers.onPointerDown,
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
      pan.dragHandlers.onPointerMove(event);
      syncPanPosition();
    },
    onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => {
      pan.dragHandlers.onPointerUp(event);
      syncPanPosition();
    },
    onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => {
      pan.dragHandlers.onPointerCancel(event);
      syncPanPosition();
    },
    onLostPointerCapture: () => {
      pan.dragHandlers.onLostPointerCapture();
      syncPanPosition();
    },
  };

  const scaled = Math.abs(zoomPercent - 100) >= 0.01 && baseSize !== null;
  const diagramStyle: CSSProperties = scaled ? {
    width: baseSize.width * (zoomPercent / 100),
    height: baseSize.height * (zoomPercent / 100),
    maxWidth: 'none',
  } : {};

  return {
    viewportRef,
    diagramRef,
    zoomPercent,
    roundedZoom: Math.round(zoomPercent),
    scaled,
    pannable,
    dragging: pan.dragging,
    panX: panPosition.x,
    panY: panPosition.y,
    diagramStyle,
    canZoomOut: active && zoomPercent > MIN_ZOOM,
    canZoomIn: active && zoomPercent < MAX_ZOOM,
    zoomOut: () => applyZoom(zoomRef.current - ZOOM_STEP, anchorAtViewportCenter()),
    zoomIn: () => applyZoom(zoomRef.current + ZOOM_STEP, anchorAtViewportCenter()),
    resetZoom: () => applyZoom(100, anchorAtViewportCenter()),
    dragHandlers,
  };
}
