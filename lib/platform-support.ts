export const APPLE_SILICON_FEATURES = {
  capforge: 'CapForge',
  callbot: 'CallBot',
  'call-assistant': 'Call Audio',
  'pocket-tts': 'Pocket TTS',
  lmstudio: 'LM Studio automatic installation',
} as const;
export type AppleSiliconFeature = keyof typeof APPLE_SILICON_FEATURES;
export interface PlatformHost { platform: string; arch: string }

export function isAppleSilicon(host: PlatformHost = { platform: process.platform, arch: process.arch }): boolean {
  return host.platform === 'darwin' && host.arch === 'arm64';
}
export function unsupportedOnThisMacReason(feature: string, host: PlatformHost = { platform: process.platform, arch: process.arch }): string | null {
  if (host.platform !== 'darwin' || host.arch !== 'x64' || !Object.hasOwn(APPLE_SILICON_FEATURES, feature)) return null;
  return `${APPLE_SILICON_FEATURES[feature as AppleSiliconFeature]} only supports Apple Silicon; unavailable on Intel Macs.`;
}
