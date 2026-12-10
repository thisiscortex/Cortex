'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { transcribeRecording } from '@/lib/voice/transcribe-recording';
import type { VoiceState } from '../types';

/**
 * What happens to a finished dictation: `review` drops the transcript into the
 * text box so it can be edited first, `send` submits it straight away.
 */
export type DictationFinish = 'review' | 'send';

type MicrophoneStatus = 'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown';

/**
 * One-shot microphone dictation for the chat composer: record, then transcribe
 * once. Cancelling at any point (including mid-transcription) drops the audio
 * and any late transcript. Continuous live voice is a separate pipeline.
 */
export function useVoiceDictation({ onTranscript, noSpeechMessage }: {
  onTranscript: (transcript: string, mode: DictationFinish) => void;
  noSpeechMessage: string;
}) {
  const [state, setState] = useState<VoiceState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  // Exposed as state (not just a ref) so the waveform can attach an analyser.
  const [stream, setStream] = useState<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  // Bumped by cancel/unmount so a pending start or transcription is ignored.
  const generationRef = useRef(0);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  const release = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      recorder.stop();
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
    setStream(null);
  }, []);

  const transcribe = async (blob: Blob, durationMs: number, mode: DictationFinish, generation: number) => {
    setState('transcribing');
    try {
      const transcript = (await transcribeRecording(blob, durationMs)).trim();
      if (generation !== generationRef.current) return;
      if (transcript) onTranscriptRef.current(transcript, mode);
      else setError(noSpeechMessage);
    } catch (e) {
      if (generation !== generationRef.current) return;
      setError(e instanceof Error ? e.message : 'Transcription failed');
    } finally {
      if (generation === generationRef.current) setState('idle');
    }
  };

  const finish = (mode: DictationFinish) => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') {
      release();
      if (state !== 'transcribing') setState('idle');
      return;
    }
    const generation = generationRef.current;
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
      const durationMs = Date.now() - startedAtRef.current;
      recorderRef.current = null;
      release();
      if (generation !== generationRef.current) return;
      if (!blob.size) {
        setError(noSpeechMessage);
        setState('idle');
        return;
      }
      void transcribe(blob, durationMs, mode, generation);
    };
    recorder.stop();
  };

  const cancel = useCallback(() => {
    generationRef.current += 1;
    release();
    setState('idle');
  }, [release]);

  const start = async () => {
    if (state !== 'idle') return;
    const generation = ++generationRef.current;
    setError(null);
    setState('requesting');
    try {
      const nativeApi = window as unknown as {
        claudeSessions?: { ensureMicrophone?: () => Promise<MicrophoneStatus> };
      };
      const status = await nativeApi.claudeSessions?.ensureMicrophone?.();
      if (status && status !== 'granted' && status !== 'not-determined') {
        throw new Error('Microphone permission denied');
      }
      if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('Voice recording is not supported in this browser.');
      }

      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (generation !== generationRef.current) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      const preferred = 'audio/webm;codecs=opus';
      const fallback = 'audio/webm';
      const recorderOptions = MediaRecorder.isTypeSupported(preferred)
        ? { mimeType: preferred }
        : MediaRecorder.isTypeSupported(fallback)
          ? { mimeType: fallback }
          : undefined;
      const recorder = new MediaRecorder(media, recorderOptions);
      chunksRef.current = [];
      streamRef.current = media;
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        setError('Recording failed');
        cancel();
      };
      startedAtRef.current = Date.now();
      setElapsedMs(0);
      recorder.start();
      setStream(media);
      setState('recording');
    } catch (e) {
      if (generation !== generationRef.current) return;
      release();
      setState('idle');
      setError(e instanceof Error ? e.message : 'Could not start microphone');
    }
  };

  useEffect(() => {
    if (state !== 'recording') {
      if (state === 'idle') setElapsedMs(0);
      return;
    }
    const update = () => setElapsedMs(Date.now() - startedAtRef.current);
    update();
    const id = window.setInterval(update, 250);
    return () => window.clearInterval(id);
  }, [state]);

  useEffect(() => () => {
    generationRef.current += 1;
    release();
  }, [release]);

  return { state, error, setError, elapsedMs, stream, start, finish, cancel };
}
