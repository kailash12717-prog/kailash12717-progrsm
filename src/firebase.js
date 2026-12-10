import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getIdToken,
  onAuthStateChanged,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut
} from 'firebase/auth';

/**
 * The client signs in with the *existing* TZSim Store accounts.
 * It creates no users and stores no passwords: Firebase Authentication does all
 * of that, exactly as on the website.
 */
let authInstance = null;

export async function initFirebase(firebaseConfig) {
  if (authInstance) return authInstance;
  const app = initializeApp(firebaseConfig);
  authInstance = getAuth(app);
  try {
    await setPersistence(authInstance, browserLocalPersistence);
  } catch {
    /* private mode / storage disabled - session simply lasts until reload */
  }
  return authInstance;
}

export function firebaseAuth() {
  return authInstance;
}

export async function signInWithAccount(email, password) {
  const credential = await signInWithEmailAndPassword(authInstance, email, password);
  return credential.user;
}

export async function signOutAccount() {
  await signOut(authInstance);
}

export function onAccountChanged(callback) {
  return onAuthStateChanged(authInstance, callback);
}

export async function requestPasswordReset(email) {
  await sendPasswordResetEmail(authInstance, email);
}

export async function currentIdToken(forceRefresh = false) {
  const user = authInstance?.currentUser;
  if (!user) return null;
  return getIdToken(user, forceRefresh);
}

const AUTH_MESSAGES = {
  'auth/invalid-email': 'That email address is not valid.',
  'auth/missing-password': 'Enter your password.',
  'auth/user-disabled': 'This account has been disabled. Contact TZSim Store support.',
  'auth/user-not-found': 'No TZSim Store account uses that email address.',
  'auth/wrong-password': 'Incorrect password. Try again or reset it on the website.',
  'auth/invalid-credential': 'Email or password is incorrect.',
  'auth/invalid-login-credentials': 'Email or password is incorrect.',
  'auth/too-many-requests': 'Too many attempts. Wait a moment, then try again.',
  'auth/network-request-failed': 'Network error. Check your connection.',
  'auth/operation-not-allowed': 'Email/password sign-in is not enabled for this Firebase project.',
  'auth/unauthorized-domain': 'This domain is not authorised in Firebase Authentication settings.',
  'auth/api-key-not-valid': 'The Firebase API key is not valid. Check the app configuration.'
};

export function describeAuthError(error) {
  const code = String(error?.code || '');
  if (AUTH_MESSAGES[code]) return AUTH_MESSAGES[code];
  if (/network/i.test(String(error?.message || ''))) return 'Network error. Check your connection and try again.';
  return error?.message || 'Sign-in failed. Please try again.';
}
