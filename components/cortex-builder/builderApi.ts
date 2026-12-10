// The release studio's one way to call /api/builder.

export async function builderApi<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/builder/${path}`, {
    ...init,
    // The header marks a request made by this release studio (see
    // isUserInterfaceRequest on the server); a click here may confirm a release.
    headers: { 'x-cortex-builder-ui': '1', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(body?.error || `Cortex Builder request failed (${res.status})`), { code: typeof body?.code === 'string' ? body.code : null });
  }
  return body as T;
}
