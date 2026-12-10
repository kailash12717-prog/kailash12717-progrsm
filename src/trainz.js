import { isNativePlatform } from './storage.js';

export const TRAINZ_TARGET = 'Trainz Simulator 1.3.7 (Android)';
const LAUNCH_KEY = 'dz7.trainz.launch';

/**
 * Installation handoff.
 *
 * This client does NOT claim to install content into Trainz automatically.
 * Trainz Simulator 1.3.7 on Android has its own content import path, and the
 * exact menu wording / storage path differs between builds. The client
 * therefore verifies the ZIP, keeps its structure untouched, and hands the
 * customer the supported, user-authorised steps.
 */
export const INSTALL_METHODS = [
  {
    title: '1. Import inside Trainz Simulator 1.3.7',
    summary: 'Preferred method: the game itself performs the import, so no private Trainz data is overwritten by this app.',
    steps: [
      'Save a copy of the verified ZIP to device storage (Completed → Save copy).',
      'Open Trainz Simulator 1.3.7 on the same device.',
      'Go to the Content Manager / content screen of the game.',
      'Choose the import option (Import Content / Install content) and pick the ZIP you saved.',
      'Wait for Trainz to finish importing, then start the route or session.'
    ],
    unverified: true
  },
  {
    title: '2. Manual file handoff',
    summary: 'Alternative when the in-game importer is unavailable in your build. Requires no root access.',
    steps: [
      'Save a copy of the ZIP to a folder you can browse (Downloads is easiest).',
      'Open your file manager and locate the saved ZIP.',
      'Use "Open with" → Trainz Simulator 1.3.7 if the build registers itself for ZIP content.',
      'If it does not, keep the ZIP in place and use the game importer from step 1.',
      'Do not unzip or rename route, session or asset identifiers — keep the package exactly as downloaded.'
    ],
    unverified: true
  }
];

export function getLaunchRecord() {
  try {
    const raw = localStorage.getItem(LAUNCH_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function setLaunchRecord(record) {
  try {
    if (record) localStorage.setItem(LAUNCH_KEY, JSON.stringify(record));
    else localStorage.removeItem(LAUNCH_KEY);
  } catch {
    /* storage disabled */
  }
}

export function launchStatusText(launch) {
  if (launch?.ok) {
    return `Launch method verified (${launch.method}). The Open Trainz button is enabled.`;
  }
  if (!isNativePlatform()) {
    return 'Opening Trainz directly is only possible inside the installed Android app. In the browser, use the installation handoff steps below.';
  }
  return 'No launch method has been verified for the installed game build yet. Run "Check launch method" once; the Open Trainz button appears only if Android confirms it.';
}

const LAUNCHER_SPECIFIERS = ['@capacitor/app-launcher', 'capacitor-app-launcher'];

async function loadLauncher() {
  for (const specifier of LAUNCHER_SPECIFIERS) {
    try {
      const module = await import(/* @vite-ignore */ specifier);
      const plugin = module.AppLauncher || module.default || module;
      if (plugin) return plugin;
    } catch {
      /* plugin not installed in this build */
    }
  }
  return null;
}

/**
 * Probes candidate launch methods and records the first one Android confirms.
 * Nothing is recorded unless the platform actually reports the app is openable.
 */
export async function probeLaunch() {
  if (!isNativePlatform()) {
    return {
      ok: false,
      reason: 'native-only',
      message: 'Direct launching requires the Android build of this client.'
    };
  }

  const launcher = await loadLauncher();
  if (!launcher) {
    return {
      ok: false,
      reason: 'plugin-missing',
      message:
        'No app-launcher plugin is bundled in this build. Add @capacitor/app-launcher (see docs/ANDROID_APK.md) and rebuild to enable launch verification.'
    };
  }

  const candidates = [
    { id: 'scheme:trainz', url: 'trainz://' },
    { id: 'scheme:trainzsimulator', url: 'trainzsimulator://' }
  ];

  for (const candidate of candidates) {
    try {
      if (typeof launcher.canOpenUrl === 'function') {
        const result = await launcher.canOpenUrl({ url: candidate.url });
        const value = typeof result === 'object' ? result.value : result;
        if (value === true) {
          const record = { ok: true, method: candidate.id, verifiedAt: new Date().toISOString() };
          setLaunchRecord(record);
          return { ...record, message: 'Launch method verified.' };
        }
      }
    } catch {
      /* try next candidate */
    }
  }

  setLaunchRecord(null);
  return {
    ok: false,
    reason: 'unverified',
    message:
      'Android did not confirm any known launch method for the installed Trainz build, so the Open Trainz button stays hidden. Use the installation handoff steps instead.'
  };
}

export async function openTrainz() {
  const record = getLaunchRecord();
  if (!record?.ok) {
    return { ok: false, message: 'No verified launch method. Use the installation handoff steps.' };
  }
  if (!isNativePlatform()) {
    return { ok: false, message: 'Opening Trainz is only possible in the Android app.' };
  }
  const launcher = await loadLauncher();
  if (!launcher?.openUrl) {
    return { ok: false, message: 'App launcher is unavailable in this build.' };
  }
  try {
    const url = record.method === 'scheme:trainzsimulator' ? 'trainzsimulator://' : 'trainz://';
    await launcher.openUrl({ url });
    return { ok: true, message: 'Requested Trainz to open.' };
  } catch (error) {
    return { ok: false, message: error?.message || 'Android refused to open Trainz.' };
  }
}
