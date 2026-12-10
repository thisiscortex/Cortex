// Thin GitHub REST helper shared by every Cortex Builder call.

const API_VERSION = '2022-11-28';

export interface GitHubRequestOptions extends RequestInit {
  /** Statuses returned to the caller instead of throwing (e.g. a probing 404). */
  allowStatuses?: number[];
}

export interface GitHubError extends Error {
  status?: number;
  body?: unknown;
}

export interface GitHubResponse<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

export async function githubRequest<T = any>(
  url: string,
  options: GitHubRequestOptions = {},
  token?: string | null,
): Promise<GitHubResponse<T>> {
  const { allowStatuses, headers, ...init } = options;
  const requestHeaders: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': API_VERSION,
    'User-Agent': 'Cortex-Builder',
    ...(headers as Record<string, string> | undefined),
  };
  if (token) requestHeaders.Authorization = `Bearer ${token}`;
  const response = await fetch(url, { ...init, headers: requestHeaders });
  const text = await response.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!response.ok && !allowStatuses?.includes(response.status)) {
    const message = body && typeof body === 'object' ? body?.message : body;
    const error: GitHubError = new Error(message || `GitHub returned ${response.status}`);
    error.status = response.status;
    error.body = body;
    throw error;
  }
  return { status: response.status, body: body as T, headers: response.headers };
}
