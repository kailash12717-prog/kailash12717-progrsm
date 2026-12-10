import { createRemoteJWKSet, jwtVerify } from 'jose';
import { demoMode, projectId } from './config.js';

/**
 * Firebase ID token verification without a service account.
 *
 * Firebase signs ID tokens with Google's public "securetoken" keys, so the
 * server can verify them with the published JWKS alone. No service account
 * private key is needed and none is stored in this repository or the client.
 */
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let jwks = null;
function keySet() {
  if (!jwks) jwks = createRemoteJWKSet(new URL(JWKS_URL));
  return jwks;
}

export class AuthError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
  }
}

export async function verifyFirebaseIdToken(idToken) {
  let result;
  try {
    result = await jwtVerify(idToken, keySet(), {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      clockTolerance: 10
    });
  } catch (error) {
    throw new AuthError(`Firebase ID token rejected: ${error.message}`);
  }
  const payload = result.payload;
  if (!payload.sub) throw new AuthError('Firebase ID token has no subject');
  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    name: typeof payload.name === 'string' ? payload.name : '',
    emailVerified: payload.email_verified === true,
    demo: false
  };
}

export const DEMO_SESSION_TOKEN = 'dz7-demo-session';
export const DEMO_USER = {
  uid: 'demo-customer',
  email: 'demo.customer@example.invalid',
  name: 'Demo Customer',
  emailVerified: true,
  demo: true
};

/**
 * Accepts a real Firebase ID token, or the local demo session while demo mode
 * is explicitly enabled (DZ7_DEMO_MODE=1). Demo mode never touches real data.
 */
export async function authenticate(idToken) {
  if (!idToken) throw new AuthError('Sign in with your TZSim Store account to continue.');
  if (demoMode && idToken === DEMO_SESSION_TOKEN) return { ...DEMO_USER };
  return verifyFirebaseIdToken(idToken);
}

export function bearerToken(req) {
  const header = req.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : '';
}
