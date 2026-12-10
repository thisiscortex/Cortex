import axios, {
  type AxiosError,
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { reportClientError } from '@/lib/observability/client';
import { routeTemplate } from '@/electron/observability/policy';
import { diagnosticFetch } from '@/lib/self-debug/client';
import { withLockedChatPin } from '@/lib/locked-chats-session';

/**
 * Standard shape of an error returned by the API
 */
export interface ApiErrorPayload {
  message: string;
  code?: string | number;
  details?: unknown;
  status?: number;
}

/**
 * Custom error class so API errors can be caught and handled uniformly
 */
export class ApiError extends Error {
  public status?: number;
  public code?: string | number;
  public details?: unknown;
  public originalError?: AxiosError;

  constructor(message: string, status?: number, code?: string | number, details?: unknown, originalError?: AxiosError) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.originalError = originalError;
  }
}

// Default token storage key
const AUTH_TOKEN_KEY = 'auth_token';

// Custom token getter (when localStorage is not used)
let customTokenGetter: (() => string | null | Promise<string | null>) | null = null;

/**
 * Configure a custom token getter (for example from a cookie, Zustand store, redux...)
 */
export function setAuthTokenGetter(getter: () => string | null | Promise<string | null>) {
  customTokenGetter = getter;
}

/**
 * Store the token in localStorage (when running on the client side)
 */
export function setAuthToken(token: string | null) {
  if (typeof window === 'undefined') return;
  if (token) {
    localStorage.setItem(AUTH_TOKEN_KEY, token);
  } else {
    localStorage.removeItem(AUTH_TOKEN_KEY);
  }
}

/**
 * Get the current token
 */
export async function getAuthToken(): Promise<string | null> {
  if (customTokenGetter) {
    return await customTokenGetter();
  }
  if (typeof window !== 'undefined') {
    return localStorage.getItem(AUTH_TOKEN_KEY);
  }
  return null;
}

/**
 * Create the default configuration for the Axios instance
 */
// Call sites pass the existing route paths (for example `/api/settings`). Do
// not add `/api` here: Axios would otherwise compose `/api` + `/api/settings`
// into `/api/api/settings`.
const DEFAULT_BASE_URL = process.env.NEXT_PUBLIC_API_URL;
const DEFAULT_TIMEOUT = 15000; // 15 giây

/**
 * Create a new axios instance with all interceptors attached
 */
export function createAxiosInstance(config?: AxiosRequestConfig): AxiosInstance {
  const instance = axios.create({
    baseURL: config?.baseURL ?? DEFAULT_BASE_URL,
    timeout: config?.timeout ?? DEFAULT_TIMEOUT,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...config?.headers,
    },
    ...config,
  });

  // ==================== REQUEST INTERCEPTOR ====================
  instance.interceptors.request.use(
    async (requestConfig: InternalAxiosRequestConfig) => {
      // 1. Attach the Bearer token automatically when present
      const token = await getAuthToken();
      if (token && requestConfig.headers) {
        requestConfig.headers.Authorization = `Bearer ${token}`;
      }

      return requestConfig;
    },
    (error: AxiosError) => {
      return Promise.reject(error);
    }
  );

  // ==================== RESPONSE INTERCEPTOR ====================
  instance.interceptors.response.use(
    (response: AxiosResponse) => {
      // Return the response unchanged
      return response;
    },
    async (error: AxiosError<any>) => {
      let errorMessage = 'Something went wrong. Please try again later.';
      let statusCode = error.response?.status;
      let errorCode = error.response?.data?.code || error.code;
      let errorDetails = error.response?.data?.details || error.response?.data;

      if (error.response) {
        // The server responded with a status code outside 2xx
        const data = error.response.data;

        if (typeof data === 'string') {
          errorMessage = data;
        } else if (data?.message || data?.error) {
          errorMessage = data.message || data.error;
        } else {
          switch (statusCode) {
            case 400:
              errorMessage = 'Invalid request (Bad Request).';
              break;
            case 401:
              errorMessage = 'Your session has expired or you do not have access.';
              if (typeof window !== 'undefined' && !window.location.pathname.includes('/login')) {
                setAuthToken(null);
              }
              break;
            case 403:
              errorMessage = 'You do not have permission to perform this action.';
              break;
            case 404:
              errorMessage = 'The requested resource was not found (404).';
              break;
            case 422:
              errorMessage = 'The submitted data is not in the expected format.';
              break;
            case 500:
            case 502:
            case 503:
            case 504:
              errorMessage = 'Internal server error. Please try again later.';
              break;
            default:
              errorMessage = `System error (${statusCode}).`;
          }
        }
      } else if (error.request) {
        // The request was sent but no response was received (Network Error, Timeout)
        if (error.code === 'ECONNABORTED' || error.message.includes('timeout')) {
          errorMessage = 'Connection timed out. Please check your network connection.';
        } else {
          errorMessage = 'Unable to reach the server. Please check your Internet connection.';
        }
      } else {
        // An error occurred while setting up the request
        errorMessage = error.message;
      }

      // Throw the normalized ApiError instance
      const apiError = new ApiError(errorMessage, statusCode, errorCode, errorDetails, error);
      return Promise.reject(apiError);
    }
  );

  return instance;
}

/**
 * Fetch transport for endpoints that need the native `Response` surface, such
 * as multipart uploads, ETag inspection, cancellation, or NDJSON streaming.
 * Keep this alongside the Axios helpers so renderer components have a single
 * API transport boundary.
 */
export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try { return await diagnosticFetch(input, withLockedChatPin(input, init)); }
  catch (error) {
    const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
    if (typeof window !== 'undefined' && !signal?.aborted) {
      const raw = input instanceof Request ? input.url : String(input);
      try {
        const url = new URL(raw, window.location.origin);
        const route = routeTemplate(url.pathname);
        if (url.origin === window.location.origin && route) reportClientError(error, {
          operation: 'request', route, method: init?.method ?? (input instanceof Request ? input.method : 'GET'),
        });
      } catch { /* Invalid input keeps the transport's original failure. */ }
    }
    throw error;
  }
}

/**
 * Default instance used across the whole application
 */
export const axiosInstance = createAxiosInstance();

/**
 * Client helper with generic types that returns `response.data` directly
 */
export const apiClient = {
  fetch: apiFetch,

  /**
   * GET request
   */
  async get<T = any>(url: string, config?: AxiosRequestConfig): Promise<T> {
    const response = await axiosInstance.get<T>(url, config);
    return response.data;
  },

  /**
   * POST request
   */
  async post<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<T> {
    const response = await axiosInstance.post<T>(url, data, config);
    return response.data;
  },

  /**
   * PUT request
   */
  async put<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<T> {
    const response = await axiosInstance.put<T>(url, data, config);
    return response.data;
  },

  /**
   * PATCH request
   */
  async patch<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<T> {
    const response = await axiosInstance.patch<T>(url, data, config);
    return response.data;
  },

  /**
   * DELETE request
   */
  async delete<T = any>(url: string, config?: AxiosRequestConfig): Promise<T> {
    const response = await axiosInstance.delete<T>(url, config);
    return response.data;
  },

  /**
   * Direct access to the underlying instance when deeper control is needed
   */
  raw: axiosInstance,
};

export default apiClient;
