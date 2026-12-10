// Readiness probing for the local Postiz stack. `docker compose up -d` returns
// as soon as the containers are created, well before Postiz serves HTTP, so
// both the Open flow (postiz-runtime.ts) and the first-run admin seed
// (postiz-seed.ts) have to wait for the web process on their own.

const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 1_000;
const REQUEST_TIMEOUT_MS = 2_000;

export async function postizResponds(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      redirect: 'manual',
      signal: controller.signal,
    });
    // Redirects commonly represent the sign-in route and still prove the web
    // process is listening. A 5xx means Postiz has not finished booting yet.
    return response.status >= 200 && response.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function waitForPostiz(
  url: string,
  timeoutMs: number = READY_TIMEOUT_MS,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await postizResponds(url)) return true;
    await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS));
  }
  return false;
}
