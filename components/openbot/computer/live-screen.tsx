/*
 * Ported from CopilotKit/openbot, commit 6826e11afd52f03c30af2d873203792acad95f63 (MIT).
 * Upstream path: app/src/components/computer/live-screen.tsx
 *
 * Kept as close to the original as the move allows: only import paths change,
 * so a diff against upstream stays readable when the pin is bumped.
 */
'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from "react";
import { pageCoordinates } from "./take-the-wheel";

/**
 * Low-latency screencast used while a human is driving the Bot's browser.
 *
 * The inline card keeps using cheap polling for passive watching. This view uses Chrome's
 * screencast socket so input and visual feedback stay synchronized during takeover.
 *
 * Follows Chrome DevTools' own `InputModel.ts` (BSD-3) for the event translation and
 * `steel-dev/steel-browser`'s casting handler (Apache-2.0) for the frame loop, because no maintained
 * library publishes this and every real implementation is one app-internal file.
 */

/**
 * CDP's modifier bitmask. Alt 1, Control 2, Meta 4, Shift 8.
 *
 * Needed or a capital letter typed with Shift arrives lower-case, and Ctrl+A selects nothing.
 */
function modifierBits(event: {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): number {
  return (
    (event.altKey ? 1 : 0) |
    (event.ctrlKey ? 2 : 0) |
    (event.metaKey ? 4 : 0) |
    (event.shiftKey ? 8 : 0)
  );
}

type Props = {
  /**
   * Computer identity is part of the stream URL so input and frames stay scoped to the active Bot.
   */
  computerId: string;
  /**
   * Where to connect, resolved by the caller from POST /api/openbot/stream.
   *
   * Upstream builds this URL itself from `window.location`, because its server
   * proxies the socket at /api/computers/:id/stream. A Next route handler
   * cannot upgrade a connection, so in Cortex the socket goes straight to the
   * bot's own loopback port and the caller supplies the address. See
   * app/api/openbot/stream/route.ts for what that costs.
   */
  streamUrl: string | null;
  /** Whether the user currently holds the wheel. Input is only sent when true. */
  driving: boolean;
  /** Called with a human-readable reason when the stream cannot be established. */
  onProblem?: (problem: string | null) => void;
};

export function LiveScreen({ computerId, streamUrl, driving, onProblem }: Props) {
  const ui = useTranslations('interfaceLabels');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  /** The size of the frames Chrome is sending, which is what input coordinates are relative to. */
  const frameSize = useRef<{ width: number; height: number } | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!streamUrl) return;
    const socket = new WebSocket(streamUrl);
    socketRef.current = socket;
    let closed = false;

    socket.onopen = () => {
      setConnected(true);
      onProblem?.(null);
    };

    socket.onmessage = async (event) => {
      let message: {
        type: string;
        data?: string;
        width?: number;
        height?: number;
        error?: string;
      };
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.type === "error") {
        onProblem?.(message.error ?? "The screen could not be shown.");
        return;
      }
      if (message.type !== "frame" || !message.data) return;

      const canvas = canvasRef.current;
      if (!canvas || closed) return;

      frameSize.current = {
        width: message.width ?? 1280,
        height: message.height ?? 800,
      };

      /**
       * Decoded off the main thread and drawn as a bitmap.
       *
       * `createImageBitmap` rather than assigning a data URI to an `<img>`: the image path decodes
       * synchronously on the main thread for every frame, which at screencast rates is the difference
       * between a smooth page and one that stutters while you are trying to click something on it.
       */
      try {
        const binary = Uint8Array.from(atob(message.data), (c) =>
          c.charCodeAt(0),
        );
        const bitmap = await createImageBitmap(
          new Blob([binary], { type: "image/jpeg" }),
        );
        if (closed) {
          bitmap.close();
          return;
        }
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
        bitmap.close();
      } catch {
        // Ignore a single corrupt frame; the next frame replaces it.
      }
    };

    socket.onerror = () => onProblem?.("The live screen could not be reached.");
    socket.onclose = () => setConnected(false);

    return () => {
      closed = true;
      socket.close();
      socketRef.current = null;
    };
    // The socket is per bot; switching bot must close this stream and open the
    // next one. `streamUrl` carries the bot, so it is the dependency that matters.
  }, [streamUrl, onProblem]);

  const send = useCallback(
    (message: Record<string, unknown>) => {
      const socket = socketRef.current;
      if (!driving || socket?.readyState !== WebSocket.OPEN) return;
      socket.send(JSON.stringify(message));
    },
    [driving],
  );

  /**
   * Convert from displayed canvas coordinates to page coordinates with the shared, tested helper.
   * A screencast frame is the viewport, so its frame size stands in for natural image size.
   */
  const at = useCallback((event: React.MouseEvent) => {
    const canvas = canvasRef.current;
    const size = frameSize.current;
    if (!canvas || !size) return null;
    return pageCoordinates(
      { naturalWidth: size.width, naturalHeight: size.height },
      canvas.getBoundingClientRect(),
      event,
    );
  }, []);

  const onMouse = useCallback(
    (kind: "pressed" | "released" | "moved") =>
      (event: React.MouseEvent<HTMLCanvasElement>) => {
        const point = at(event);
        if (!point) return;
        send({
          type: "mouse",
          event: kind,
          ...point,
          button:
            event.button === 2
              ? "right"
              : event.button === 1
                ? "middle"
                : "left",
          clickCount: kind === "moved" ? 0 : 1,
          modifiers: modifierBits(event),
        });
      },
    [at, send],
  );

  /**
   * Keystrokes, forwarded while driving.
   *
   * Listen on window because canvas cannot hold focus. `preventDefault` keeps Tab and typing directed
   * at the remote page while takeover is active.
   *
   * CORTEX CHANGE — `typingInThisApp`. Upstream's takeover fills the screen and
   * has no fields of its own, so swallowing every key is right there. Here the
   * live screen shares a page with the address bar, and a window-level handler
   * that prevents the default on every keydown made that field impossible to
   * type into: each character was forwarded to the bot's browser and the input
   * never saw it. The bug reads as "the text box is broken".
   */
  useEffect(() => {
    if (!driving) return;
    /** Is the person typing into Cortex's own UI rather than at the bot? */
    const typingInThisApp = () => {
      const active = document.activeElement as HTMLElement | null;
      if (!active) return false;
      const tag = active.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || active.isContentEditable;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") return; // Escape still closes the view.
      if (typingInThisApp()) return;
      event.preventDefault();
      send({
        type: "key",
        event: "down",
        key: event.key,
        code: event.code,
        // Only a printable character carries text. Sending text for Backspace makes Chrome insert a
        // character instead of deleting one.
        ...(event.key.length === 1 ? { text: event.key } : {}),
        modifiers: modifierBits(event),
      });
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Escape") return;
      if (typingInThisApp()) return;
      event.preventDefault();
      send({
        type: "key",
        event: "up",
        key: event.key,
        code: event.code,
        modifiers: modifierBits(event),
      });
    };
    /** Paste arrives as one block; CDP inserts it as text rather than key events. */
    const onPaste = (event: ClipboardEvent) => {
      // Pasting a URL into the address bar must reach the address bar.
      if (typingInThisApp()) return;
      const text = event.clipboardData?.getData("text");
      if (!text) return;
      event.preventDefault();
      send({ type: "text", text });
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("paste", onPaste);
    };
  }, [driving, send]);

  return (
    <canvas
      ref={canvasRef}
      className={`block h-auto w-full ${driving ? "cursor-crosshair" : ""}`}
      // Only forward input during takeover.
      {...(driving
        ? {
            onMouseDown: onMouse("pressed"),
            onMouseUp: onMouse("released"),
            onMouseMove: onMouse("moved"),
            onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
            onWheel: (event: React.WheelEvent<HTMLCanvasElement>) => {
              const point = at(event);
              if (!point) return;
              event.preventDefault();
              send({
                type: "wheel",
                ...point,
                deltaX: event.deltaX,
                deltaY: event.deltaY,
                modifiers: modifierBits(event),
              });
            },
          }
        : {})}
      aria-label={
        driving
          ? ui('screenControlHint')
          : ui('theAssistantSScreenLive')
      }
      data-connected={connected}
    />
  );
}
