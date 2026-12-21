import type { AppState } from '../types';
import { getServerUrl } from './configService';

let sessionToken = '';

export const getSessionHeaders = (): Record<string, string> =>
  sessionToken ? { Authorization: 'Bearer ' + sessionToken } : {};

export const endSession = () => {
  const headers = getSessionHeaders();
  sessionToken = '';
  if (headers.Authorization) {
    void fetch(getServerUrl() + '/api/logout', { method: 'POST', headers }).catch(() => {});
  }
};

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
  return {
    ...state,
    users: state.users || [],
    tasks: state.tasks || [],
    departments: state.departments || [],
    templates: state.templates || []
  };
};
