export class ApiError extends Error {
  constructor(message, status = 0, code = '') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

let tokenProvider = async () => null;

/** The app registers how to obtain a fresh Firebase ID token. */
export function setTokenProvider(fn) {
  tokenProvider = fn;
}

async function request(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth) {
    const token = await tokenProvider();
    if (!token) throw new ApiError('You are signed out. Sign in again to continue.', 401, 'no_token');
    headers.authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new ApiError('Network error. Check your connection and try again.', 0, 'network');
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    throw new ApiError(data?.error || `Request failed (HTTP ${response.status}).`, response.status, data?.code || '');
  }
  return data;
}

export const api = {
  config: () => request('/api/config', { auth: false }),
  demoLogin: () => request('/api/auth/demo', { method: 'POST', auth: false, body: {} }),
  me: () => request('/api/me'),
  purchases: () => request('/api/purchases'),
  authorizeDownload: (orderId) => request('/api/download/authorize', { method: 'POST', body: { orderId } }),
  verifyDigest: async (orderId, sha256) => {
    const result = await request('/api/download/verify', { method: 'POST', body: { orderId, sha256 } });
    // The API reports `match` as a boolean; every caller compares the string states.
    const match = result.match === true ? 'match' : result.match === false ? 'mismatch' : 'unverified';
    return { ...result, match, matched: result.match === true };
  },
  authToken: () => tokenProvider()
};
