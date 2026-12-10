'use client';

import jsQR from 'jsqr';
import { RefObject, useEffect, useRef, useState } from 'react';
import { dopamineMobileLinkBridge, PAIRING_URI_PREFIX } from './dopamineMobileLinkBridge';

export type ScannerState = 'starting' | 'scanning' | 'denied' | 'nocamera' | 'error';

const SCAN_INTERVAL_MS = 150;
const SCAN_TIMEOUT_MS = 120_000;

/**
 * Reads a Dopamine pairing QR from the camera. The camera lease and every media track are released
 * as soon as a code is read, the scanner unmounts, or the timeout passes.
 */
export function useQrScanner(videoRef: RefObject<HTMLVideoElement | null>, onCode: (code: string) => void) {
  const [state, setState] = useState<ScannerState>('starting');
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const bridge = dopamineMobileLinkBridge();

    const stop = () => {
      if (timer) clearInterval(timer);
      if (timeout) clearTimeout(timeout);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      void bridge?.endCamera?.().catch(() => undefined);
    };

    (async () => {
      try {
        if (bridge?.beginCamera && await bridge.beginCamera() === 'denied') {
          if (!cancelled) setState('denied');
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          // A phone screen is small in the frame; the default 640x480 leaves too few pixels per QR module.
          video: { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        const video = videoRef.current;
        if (cancelled || !video) { stop(); return; }
        video.srcObject = stream;
        await video.play();
        setState('scanning');

        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d', { willReadFrequently: true });
        timer = setInterval(() => {
          if (!context || video.readyState < video.HAVE_ENOUGH_DATA || !video.videoWidth) return;
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const image = context.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' });
          if (code?.data.startsWith(PAIRING_URI_PREFIX)) {
            stop();
            onCodeRef.current(code.data);
          }
        }, SCAN_INTERVAL_MS);
        timeout = setTimeout(() => { stop(); if (!cancelled) setState('error'); }, SCAN_TIMEOUT_MS);
      } catch (error) {
        stop();
        if (cancelled) return;
        const name = error instanceof DOMException ? error.name : '';
        setState(name === 'NotAllowedError' ? 'denied' : name === 'NotFoundError' ? 'nocamera' : 'error');
      }
    })();

    return () => { cancelled = true; stop(); };
  }, [videoRef]);

  return state;
}
