import type { MobileDeviceKey } from '@/components/mobile-emulator/DeviceKeyboardCapture';

export interface IosSimulatorDevice {
  udid: string;
  name: string;
  runtime: string;
  state: 'Booted' | 'Shutdown';
}
export type IosSimulatorSetupState = 'no-xcode' | 'select-xcode' | 'license' | 'first-launch' | 'no-runtime' | 'error';
export interface IosSimulatorSetup {
  state: IosSimulatorSetupState;
  detail: string;
}
export interface IosSimulatorStatus {
  available: boolean;
  reason: string | null;
  interactiveHelper: boolean;
  attachment: {
    device: IosSimulatorDevice;
    bootedByCortex: boolean;
    pointSize: { width: number; height: number } | null;
    interactive: boolean;
    keyboard: boolean;
    streaming: boolean;
    agentAction: string | null;
    buildJob: {
      id: string;
      state: 'running' | 'succeeded' | 'failed' | 'cancelled';
      phase: string;
      startedAt: number;
      finishedAt: number | null;
      result: { scheme: string; bundleId: string; launched: true } | null;
      error: { code: string; message: string } | null;
    } | null;
  } | null;
}

export interface IosSimulatorBridge {
  status(owner: string): Promise<IosSimulatorStatus>;
  list(): Promise<{ available: boolean; devices: IosSimulatorDevice[]; interactiveHelper: boolean; setup?: IosSimulatorSetup | null }>;
  openXcode?(): Promise<boolean>;
  attach(owner: string, udid: string): Promise<IosSimulatorStatus>;
  activate(owner: string): Promise<IosSimulatorStatus>;
  deactivate(owner: string): Promise<IosSimulatorStatus>;
  suspend(owner: string): Promise<IosSimulatorStatus>;
  detach(owner: string): Promise<IosSimulatorStatus>;
  release?(owner: string): Promise<IosSimulatorStatus>;
  adopt(from: string, to: string): Promise<IosSimulatorStatus>;
  shutdown(owner: string): Promise<IosSimulatorStatus>;
  tap(input: { owner: string; x: number; y: number }): Promise<boolean>;
  swipe(input: {
    owner: string;
    startX: number;
    startY: number;
    endX: number;
    endY: number;
  }): Promise<boolean>;
  type(owner: string, text: string): Promise<boolean>;
  key(owner: string, key: MobileDeviceKey): Promise<boolean>;
  button(owner: string, button: 'home' | 'lock' | 'side-button'): Promise<boolean>;
  onFrame(callback: (frame: {
    owner: string;
    sequence: number;
    mimeType: 'image/jpeg';
    bytes: Uint8Array;
  }) => void): () => void;
  onChanged(callback: (payload: { owner: string; status: IosSimulatorStatus }) => void): () => void;
  onError(callback: (payload: { owner: string; message: string }) => void): () => void;
  onAgentActivity(callback: (payload: { owner: string; active: boolean; action: string }) => void): () => void;
  onLaunch?(callback: (payload: {
    owner: string;
    device: IosSimulatorDevice;
    bundleId: string;
    scheme: string;
  }) => void): () => void;
}
