import type { MobileDeviceKey } from '@/components/mobile-emulator/DeviceKeyboardCapture';

export interface AndroidEmulatorDevice {
  id: string;
  name: string;
  runtime: string;
  state: 'Booted' | 'Shutdown';
  serial: string | null;
}

export interface AndroidEmulatorStatus {
  available: boolean;
  reason: string | null;
  interactiveHelper: boolean;
  attachment: {
    device: AndroidEmulatorDevice;
    bootedByCortex: boolean;
    pointSize: { width: number; height: number } | null;
    interactive: boolean;
    keyboard: boolean;
    frameTransport: 'grpc' | 'adb';
    unicodeKeyboard: boolean;
    streaming: boolean;
    agentAction: string | null;
    buildJob: {
      id: string;
      state: 'running' | 'succeeded' | 'failed' | 'cancelled';
      phase: string;
      startedAt: number;
      finishedAt: number | null;
      result: { project: string; packageName: string; activity: string; launched: true } | null;
      error: { code: string; message: string } | null;
    } | null;
  } | null;
}

export type AndroidEmulatorFrame = {
  owner: string;
  sequence: number;
  sourceSequence?: number;
  encoding: 'png';
  mimeType: 'image/png';
  bytes: Uint8Array;
};

export interface AndroidEmulatorBridge {
  status(owner: string): Promise<AndroidEmulatorStatus>;
  list(): Promise<{ available: boolean; reason: string | null; devices: AndroidEmulatorDevice[] }>;
  attach(owner: string, avd: string): Promise<AndroidEmulatorStatus>;
  activate(owner: string): Promise<AndroidEmulatorStatus>;
  deactivate(owner: string): Promise<AndroidEmulatorStatus>;
  suspend(owner: string): Promise<AndroidEmulatorStatus>;
  detach(owner: string): Promise<AndroidEmulatorStatus>;
  release?(owner: string): Promise<AndroidEmulatorStatus>;
  adopt(from: string, to: string): Promise<AndroidEmulatorStatus>;
  shutdown(owner: string): Promise<AndroidEmulatorStatus>;
  tap(input: { owner: string; x: number; y: number }): Promise<boolean>;
  swipe(input: { owner: string; startX: number; startY: number; endX: number; endY: number }): Promise<boolean>;
  type(owner: string, text: string): Promise<boolean>;
  key(owner: string, key: MobileDeviceKey): Promise<boolean>;
  button(owner: string, button: 'home' | 'back' | 'recent' | 'power'): Promise<boolean>;
  framePresented(owner: string, sequence: number): void;
  onFrame(callback: (frame: AndroidEmulatorFrame) => void): () => void;
  onChanged(callback: (payload: { owner: string; status: AndroidEmulatorStatus }) => void): () => void;
  onError(callback: (payload: { owner: string; message: string }) => void): () => void;
  onAgentActivity(callback: (payload: { owner: string; active: boolean; action: string }) => void): () => void;
  onLaunch?(callback: (payload: { owner: string; device: AndroidEmulatorDevice; packageName: string; activity: string; project: string }) => void): () => void;
}
