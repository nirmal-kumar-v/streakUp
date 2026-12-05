import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { Capacitor } from '@capacitor/core';

// Normalize base URL (strip trailing slash)
// Preserves existing /api for web and PWA, while directing native Android to the live production API.
const defaultBaseUrl = Capacitor.isNativePlatform()
  ? 'https://streak-up-henna.vercel.app/api'
  : '/api';
const rawBaseUrl = import.meta.env.VITE_API_URL || defaultBaseUrl;
const API_BASE_URL = rawBaseUrl.replace(/\/+$/, '');

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 45000, // 45s timeout handles serverless/Neon DB cold starts gracefully without premature timeouts
  headers: {
    'Content-Type': 'application/json',
  },
});

/**
 * Reliable background POST using fetch(..., { keepalive: true }).
 * Guarantees the browser / mobile WebView will NOT abort the request if the user
 * ticks a habit and immediately closes the tab, navigates away, or leaves the app.
 */
export async function keepalivePost<T = any>(path: string, body?: unknown): Promise<T> {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${API_BASE_URL}${normalizedPath}`;
  const isAdminEndpoint = normalizedPath.startsWith('/admin') || normalizedPath.includes('/admin/');
  const token = isAdminEndpoint
    ? localStorage.getItem('streakup_admin_token')
    : localStorage.getItem('streakup_token');

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const bodyStr = body !== undefined ? JSON.stringify(body) : undefined;
  const doFetch = () =>
    fetch(url, {
      method: 'POST',
      headers,
      body: bodyStr,
      keepalive: true,
    });

  let res: Response;
  try {
    res = await doFetch();
    if ([502, 503, 504].includes(res.status)) {
      await new Promise((r) => setTimeout(r, 1200));
      res = await doFetch();
    }
  } catch {
    // One safe retry for transient network hiccup / cold start
    await new Promise((r) => setTimeout(r, 1200));
    res = await doFetch();
  }

  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const err: any = new Error(data?.error || data?.message || `Request failed with status ${res.status}`);
    err.response = { status: res.status, data };
    throw err;
  }

  return data as T;
}

// Request interceptor: attach token (prioritizes streakup_admin_token for /admin endpoints)
apiClient.interceptors.request.use((config) => {
  const isAdminEndpoint = config.url && (config.url.startsWith('/admin') || config.url.includes('/admin/'));
  const token = isAdminEndpoint
    ? localStorage.getItem('streakup_admin_token')
    : localStorage.getItem('streakup_token');

  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Guard against multiple simultaneous redirect loops
let isRedirectingToLogin = false;

// Response interceptor: handle token expiry & single safe retry for idempotent cold starts
apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const config = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;

    // Serverless / cold-start resilience:
    // Retry once on transient 502/503/504 or timeout for idempotent GETs and idempotent completion/uncompletion POSTs.
    const method = config?.method?.toUpperCase();
    const url = config?.url || '';
    const isIdempotentActionPost =
      method === 'POST' &&
      (url.endsWith('/complete') ||
        url.endsWith('/uncomplete') ||
        url.endsWith('/complete-all') ||
        url.endsWith('/uncomplete-all'));

    if (
      config &&
      (method === 'GET' || isIdempotentActionPost) &&
      !config._retry &&
      (error.code === 'ECONNABORTED' ||
        (error.response?.status && [502, 503, 504].includes(error.response.status)))
    ) {
      config._retry = true;
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return apiClient(config);
    }

    if (error.response?.status === 403 && (error.response?.data as any)?.isDeletedAccount) {
      if (!isRedirectingToLogin) {
        isRedirectingToLogin = true;
        localStorage.removeItem('streakup_token');
        localStorage.removeItem('streakup_user');
        window.location.href = '/login?deleted=true';
      }
    }

    if (error.response?.status === 401) {
      // If unauthorized and we had a token, remove it safely
      const hasToken = Boolean(localStorage.getItem('streakup_token'));
      const isLoginOrAuth =
        window.location.pathname.includes('/login') ||
        window.location.pathname.includes('/register') ||
        window.location.pathname.includes('/streakup-karo') ||
        window.location.pathname.includes('/admin');

      if (hasToken && !isLoginOrAuth && !isRedirectingToLogin) {
        isRedirectingToLogin = true;
        localStorage.removeItem('streakup_token');
        localStorage.removeItem('streakup_user');
        window.location.href = '/login?expired=true';
      }
    }

    return Promise.reject(error);
  }
);

export default apiClient;
