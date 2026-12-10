// Credential and key material is never uploadable from the Cortex Browser, even
// with approval: an approval prompt is exactly what an injected page wants to
// put in front of the user. Checked before the prompt; the Electron owner
// re-checks the resolved real path (electron/internal-browser-devtools.js).
const DENIED_SEGMENTS = new Set(['.ssh', '.aws', '.gnupg', '.git', '.docker', '.kube', 'keychains']);
const DENIED_NAME = /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|.*\.(?:pem|key|p12|pfx|keychain(?:-db)?))$/i;

export function isDeniedUploadPath(file: string): boolean {
  const segments = file.split(/[\\/]+/).filter(Boolean);
  const name = segments.at(-1) || '';
  return segments.some((segment) => DENIED_SEGMENTS.has(segment.toLowerCase())) || DENIED_NAME.test(name);
}
