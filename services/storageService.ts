import type { AppState } from '../types';
import { getServerUrl } from './configService';

let sessionToken = '';
let credentials: { email: string; password: string; userId: string } | null = null;
let recovery: Promise<boolean> | null = null;

export const getSessionHeaders = (): Record<string, string> =>
  sessionToken ? { Authorization: 'Bearer ' + sessionToken } : {};

export const endSession = () => {
  const headers = getSessionHeaders();
  sessionToken = '';
  credentials = null;
  recovery = null;
  if (headers.Authorization) {
    void fetch(getServerUrl() + '/api/logout', { method: 'POST', headers }).catch(() => {});
  }
};

export async function fetchWithSession(url: string, options: RequestInit = {}) {
  const account = credentials;
  const token = sessionToken;
  const send = () => {
    const headers = new Headers(options.headers);
    const authorization = getSessionHeaders().Authorization;
    if (authorization) headers.set('Authorization', authorization);
    return fetch(url, { ...options, headers });
  };
  const response = await send();
  if (response.status !== 401 || !account || credentials !== account || options.signal?.aborted) return response;

  if (token === sessionToken && !recovery) {
    const pending = (async () => {
      try {
        const renewed = await fetch(getServerUrl() + '/api/session/recover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: account.email, password: account.password }),
          signal: AbortSignal.timeout(8000)
        });
        if (!renewed.ok) return false;
        const result = await renewed.json();
        if (credentials !== account || result.state?.currentUser?.id !== account.userId ||
          typeof result.token !== 'string' || !result.token) return false;
        sessionToken = result.token;
        return true;
      } catch {
        return false;
      }
    })();
    recovery = pending;
    void pending.then(() => {
      if (recovery === pending) recovery = null;
    });
  }
  const recovered = token !== sessionToken || await recovery;
  return recovered && credentials === account && !options.signal?.aborted ? send() : response;
}

export const loadStateSecure = async (email: string, password: string): Promise<AppState> => {
  const baseUrl = getServerUrl();
  let response: Response;
  try {
    response = await fetch(baseUrl + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, createSession: true })
    });
  } catch {
    throw new Error('Không kết nối được máy chủ tại ' + baseUrl + '. Kiểm tra cấu hình máy chủ hoặc kết nối mạng.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(result?.message || 'Máy chủ từ chối đăng nhập (HTTP ' + response.status + ').');
  }
  if (!result?.state?.currentUser?.id) {
    throw new Error('Máy chủ tại ' + baseUrl + ' trả về dữ liệu đăng nhập không hợp lệ.');
  }

  const { state, token } = result;
  sessionToken = token || '';
  credentials = { email, password, userId: state.currentUser.id };
  recovery = null;
  return {
    ...state,
    users: state.users || [],
    tasks: state.tasks || [],
    departments: state.departments || [],
    templates: state.templates || []
  };
};
