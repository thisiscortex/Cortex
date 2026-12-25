import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import type { VoiceConversationState } from '@/lib/voice/types';
import { getVoiceFaceTargets } from '@/lib/voice/face-points';
import { Mic, MicOff, Volume2, VolumeX } from 'lucide-react';

export const JARVIS_ORB_RENDER_SIZE = 260;
export const JARVIS_ORB_INLINE_SIZE = 168;

/**
 * `level` (0..1, written by the caller each frame) makes the orb follow real audio:
 * the mouth opens with the voice and the particles swell with it. Without it the
 * orb animates from the state alone, as in the chat view.
 */
export function JarvisVoiceOrb({ state, size = JARVIS_ORB_RENDER_SIZE, level, tint }: { state: VoiceConversationState; size?: number; level?: { current: number }; tint?: readonly [string, string] }) {
  const t = useTranslations('chat');

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const levelRef = useRef(level);
  levelRef.current = level;
  const [tintFrom, tintTo] = tint ?? [];

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const renderSize = JARVIS_ORB_RENDER_SIZE;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = renderSize * dpr;
    canvas.height = renderSize * dpr;
    context.scale(dpr, dpr);

    const sprite = document.createElement('canvas');
    sprite.width = 32;
    sprite.height = 32;
    const spriteContext = sprite.getContext('2d');
    if (!spriteContext) return;
    const gradient = spriteContext.createRadialGradient(16, 16, 0, 16, 16, 16);
    gradient.addColorStop(0, 'rgba(225, 240, 255, 1)');
    gradient.addColorStop(0.34, 'rgba(125, 190, 255, 0.72)');
    gradient.addColorStop(0.72, 'rgba(91, 140, 255, 0.28)');
    gradient.addColorStop(1, 'rgba(120, 90, 255, 0)');
    spriteContext.fillStyle = gradient;
    spriteContext.fillRect(0, 0, 32, 32);

    const faceSprite = document.createElement('canvas');
    faceSprite.width = 20;
    faceSprite.height = 20;
    const faceSpriteContext = faceSprite.getContext('2d');
    if (!faceSpriteContext) return;
    const faceGradient = faceSpriteContext.createRadialGradient(10, 10, 0, 10, 10, 10);
    faceGradient.addColorStop(0, 'rgba(245, 250, 255, 1)');
    faceGradient.addColorStop(0.22, 'rgba(220, 238, 255, 0.98)');
    faceGradient.addColorStop(0.52, 'rgba(120, 184, 255, 0.42)');
    faceGradient.addColorStop(1, 'rgba(91, 140, 255, 0)');
    faceSpriteContext.fillStyle = faceGradient;
    faceSpriteContext.fillRect(0, 0, 20, 20);

    let seed = 0x4a415256;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const golden = Math.PI * (3 - Math.sqrt(5));
    const gaussian = (x: number, y: number, centerX: number, centerY: number, spreadX: number, spreadY: number) => {
      const dx = (x - centerX) / spreadX;
      const dy = (y - centerY) / spreadY;
      return Math.exp(-(dx * dx + dy * dy) * 0.5);
    };
    const referenceFaceDepth = (x: number, y: number) => {
      const normalizedX = x / 0.84;
      const normalizedY = (y + 0.03) / 1.03;
      const dome = Math.max(0, 1 - normalizedX * normalizedX - normalizedY * normalizedY);
      const eyeSockets = Math.max(
        gaussian(x, y, -0.28, -0.23, 0.18, 0.11),
        gaussian(x, y, 0.28, -0.23, 0.18, 0.11),
      );
      const noseBridge = gaussian(x, y, 0, -0.06, 0.08, 0.31);
      const noseTip = gaussian(x, y, 0, 0.2, 0.15, 0.14);
      const lips = gaussian(x, y, 0, 0.4, 0.31, 0.12);
      const chin = gaussian(x, y, 0, 0.68, 0.29, 0.17);
      return -0.38 * Math.sqrt(dome)
        + eyeSockets * 0.13
        - noseBridge * 0.16
        - noseTip * 0.24
        - lips * 0.05
        - chin * 0.06;
    };
    const points = getVoiceFaceTargets().map((target, index) => {
      const orbVisible = index < 900;
      const sphereIndex = Math.min(index, 899);
      const y = 1 - (sphereIndex / 899) * 2;
      const radius = Math.sqrt(1 - y * y);
      const theta = golden * sphereIndex;
      return {
        orbVisible,
        x: Math.cos(theta) * radius,
        y,
        z: Math.sin(theta) * radius,
        reach: 1 + (random() < 0.12 ? random() * 0.8 : 0),
        phase: random() * Math.PI * 2,
        faceX: target.x,
        faceY: target.y,
        faceZ: referenceFaceDepth(target.x, target.y),
        faceBrightness: target.brightness,
      };
    });

    let angle = 0;
    let amplitude = 0;
    let faceMix = 0;
    let mouthOpen = 0.05;
    let faceYaw = 0;
    const neutralFacePitch = 0.018;
    let facePitch = neutralFacePitch;
    let previousFrameTime = 0;
    let frameId = 0;
    const draw = (time: number) => {
      const frameDuration = previousFrameTime
        ? Math.min(50, Math.max(1, time - previousFrameTime))
        : 1000 / 60;
      previousFrameTime = time;
      const smoothToward = (responseMs: number) => (
        reducedMotion ? 1 : 1 - Math.exp(-frameDuration / responseMs)
      );
      const current = stateRef.current;
      const speaking = current === 'speaking';
      const listening = current === 'capturing' || current === 'awaiting_approval';
      const working = current === 'thinking' || current === 'finalizing' || current === 'arming';
      const speed = speaking ? 0.0022 : working ? 0.011 : listening ? 0.0042 : 0.0016;
      const heard = levelRef.current ? Math.min(1, Math.max(0, levelRef.current.current)) : null;
      const target = speaking
        ? (heard === null ? 0.16 + 0.06 * Math.abs(Math.sin(time * 0.008)) : 0.14 + 0.3 * heard)
        : listening
          ? (heard === null ? 0.34 + 0.16 * Math.abs(Math.sin(time * 0.012)) : 0.26 + 0.4 * heard)
          : working
            ? 0.24 + 0.1 * Math.sin(time * 0.006)
            : 0.12 + 0.05 * Math.sin(time * 0.002);
      angle += reducedMotion ? 0 : speed;
      amplitude += (target - amplitude) * (reducedMotion ? 1 : 0.15);
      faceMix += ((speaking ? 1 : 0) - faceMix) * smoothToward(140);
      context.clearRect(0, 0, renderSize, renderSize);
      context.globalCompositeOperation = 'lighter';
      const sin = Math.sin(angle);
      const cos = Math.cos(angle);
      const mouthWave = reducedMotion
        ? 0
        : Math.abs(
          0.68 * Math.sin(time * 0.011)
          + 0.32 * Math.sin(time * 0.018 + 1.4),
        );
      const easedMouthWave = mouthWave * mouthWave * (3 - 2 * mouthWave);
      const mouthTarget = speaking ? 0.05 + 0.95 * (heard === null ? easedMouthWave : Math.min(1, heard * 1.4)) : 0.05;
      mouthOpen += (mouthTarget - mouthOpen) * smoothToward(85);
      const faceBreath = reducedMotion ? 1 : 1 + 0.004 * Math.sin(time * 0.002);
      const faceYawTarget = speaking && !reducedMotion ? Math.sin(time * 0.00042) * 0.075 : 0;
      const facePitchTarget = neutralFacePitch
        + (speaking && !reducedMotion ? Math.sin(time * 0.00055 + 0.8) * 0.006 : 0);
      faceYaw += (faceYawTarget - faceYaw) * smoothToward(220);
      facePitch += (facePitchTarget - facePitch) * smoothToward(260);
      const faceYawSin = Math.sin(faceYaw);
      const faceYawCos = Math.cos(faceYaw);
      const facePitchSin = Math.sin(facePitch);
      const facePitchCos = Math.cos(facePitch);
      for (const point of points) {
        const wobble = 1
          + 0.06 * Math.sin(time * 0.004 + point.phase)
          + amplitude * 0.2 * Math.sin(time * 0.01 + point.phase * 1.7);
        const radius = 76 * point.reach * (1 + amplitude * 0.5) * wobble;
        const rotatedX = point.x * cos - point.z * sin;
        const rotatedZ = point.x * sin + point.z * cos;
        const orbX = rotatedX * radius;
        const orbY = point.y * radius;
        const orbZ = rotatedZ * radius;
        const upperLipWeight = gaussian(point.faceX, point.faceY, 0, 0.355, 0.27, 0.026);
        const lowerLipWeight = gaussian(point.faceX, point.faceY, 0, 0.43, 0.28, 0.03);
        const lipWeight = Math.max(upperLipWeight, lowerLipWeight);
        const upperLipOffset = -mouthOpen * upperLipWeight * 0.03;
        const lowerLipOffset = mouthOpen * lowerLipWeight * 0.043;
        const lipPucker = 1 - mouthOpen * lipWeight * 0.07;
        const rawFaceX = point.faceX * lipPucker * 96 * faceBreath;
        const rawFaceY = (point.faceY + upperLipOffset + lowerLipOffset) * 96 * faceBreath;
        const rawFaceZ = (point.faceZ - mouthOpen * lipWeight * 0.012) * 96;
        const yawedFaceX = rawFaceX * faceYawCos - rawFaceZ * faceYawSin;
        const yawedFaceZ = rawFaceX * faceYawSin + rawFaceZ * faceYawCos;
        const faceX = yawedFaceX;
        const faceY = rawFaceY * facePitchCos - yawedFaceZ * facePitchSin + 2;
        const faceZ = rawFaceY * facePitchSin + yawedFaceZ * facePitchCos;
        const positionMix = point.orbVisible ? faceMix : 1;
        const x = orbX + (faceX - orbX) * positionMix;
        const y = orbY + (faceY - orbY) * positionMix;
        const z = orbZ + (faceZ - orbZ) * positionMix;
        const perspectiveDistance = 280 + faceMix * 10;
        const scale = perspectiveDistance / (perspectiveDistance + z);
        const depth = (z / 76 + 1.6) / 3.2;
        const orbDotSize = (2.8 + amplitude * 3.2) * scale * (point.reach > 1 ? 1.35 : 1);
        const orbAlpha = Math.max(0.09, Math.min(1, depth)) * (0.62 + amplitude * 0.38);
        const faceNearness = Math.max(0, Math.min(1, (18 - faceZ) / 68));
        const mouthInteriorWeight = gaussian(point.faceX, point.faceY, 0, 0.392, 0.22, 0.016);
        const mouthVisibility = 1 - mouthOpen * mouthInteriorWeight * 0.92;
        const neckFade = point.faceY > 0.75 ? Math.max(0.24, 1 - (point.faceY - 0.75) * 0.75) : 1;
        const faceAlpha = (0.42 + point.faceBrightness * 0.58)
          * mouthVisibility
          * neckFade
          * (0.88 + faceNearness * 0.12);
        const faceDotSize = (1.3 + point.faceBrightness * 0.7) * scale;
        if (point.orbVisible && faceMix < 0.999) {
          context.globalAlpha = orbAlpha * (1 - faceMix);
          context.drawImage(
            sprite,
            renderSize / 2 + x * scale - orbDotSize / 2,
            renderSize / 2 + y * scale - orbDotSize / 2,
            orbDotSize,
            orbDotSize,
          );
        }
        if (faceMix > 0.001) {
          context.globalAlpha = faceAlpha * faceMix;
          context.drawImage(
            faceSprite,
            renderSize / 2 + x * scale - faceDotSize / 2,
            renderSize / 2 + y * scale - faceDotSize / 2,
            faceDotSize,
            faceDotSize,
          );
        }
      }
      context.globalAlpha = 1;
      if (tintFrom && tintTo) {
        // Recolours the particles only; their alpha keeps the depth and the face.
        const wash = context.createLinearGradient(40, 40, renderSize - 40, renderSize - 40);
        wash.addColorStop(0, tintFrom);
        wash.addColorStop(1, tintTo);
        context.globalCompositeOperation = 'source-atop';
        context.fillStyle = wash;
        context.fillRect(0, 0, renderSize, renderSize);
      }
      context.globalCompositeOperation = 'source-over';
      if (!reducedMotion) frameId = window.requestAnimationFrame(draw);
    };
    draw(0);
    return () => {
      if (frameId) window.cancelAnimationFrame(frameId);
    };
  }, [tintFrom, tintTo]);

  return (
    <canvas
      ref={canvasRef}
      className="jarvis-voice-orb"
      width={JARVIS_ORB_RENDER_SIZE}
      height={JARVIS_ORB_RENDER_SIZE}
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  );
}

export function LiveVoiceAudioControls({
  inputMuted,
  outputMuted,
  onToggleInput,
  onToggleOutput,
  compact = false,
}: {
  inputMuted: boolean;
  outputMuted: boolean;
  onToggleInput: () => void;
  onToggleOutput: () => void;
  compact?: boolean;
}) {
  const t = useTranslations('chat');
  const inputLabel = inputMuted ? t('unmuteMic') : t('muteMic');
  const outputLabel = outputMuted ? t('unmuteVoice') : t('muteVoice');
  return (
    <div className={`live-voice-audio-controls${compact ? ' compact' : ''}`} role="group" aria-label={t('liveVoiceAudioControls')}>
      <button
        type="button"
        className="live-voice-audio-toggle"
        aria-label={inputLabel}
        aria-pressed={inputMuted}
        title={inputLabel}
        onClick={onToggleInput}
      >
        {inputMuted
          ? <MicOff size={16} strokeWidth={2.2} aria-hidden="true" />
          : <Mic size={16} strokeWidth={2.2} aria-hidden="true" />}
      </button>
      <button
        type="button"
        className="live-voice-audio-toggle"
        aria-label={outputLabel}
        aria-pressed={outputMuted}
        title={outputLabel}
        onClick={onToggleOutput}
      >
        {outputMuted
          ? <VolumeX size={16} strokeWidth={2.2} aria-hidden="true" />
          : <Volume2 size={16} strokeWidth={2.2} aria-hidden="true" />}
      </button>
    </div>
  );
}

export default JarvisVoiceOrb;
