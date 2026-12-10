import { api, setTokenProvider } from './api.js';
import {
  currentIdToken,
  describeAuthError,
  initFirebase,
  onAccountChanged,
  requestPasswordReset,
  signInWithAccount,
  signOutAccount
} from './firebase.js';
import { DownloadManager, STATUS } from './downloader.js';
import { detectStorage, formatBytes, saveCopy } from './storage.js';
import { renderApp, showBootError, toast } from './views.js';
import { getLaunchRecord, openTrainz, probeLaunch } from './trainz.js';

const state = {
  view: 'login',
  config: null,
  demo: false,
  session: null,
  purchases: [],
  loading: false,
  error: '',
  authBusy: false,
  tasks: [],
  storage: null,
  launch: null,
  userField: 'userId',
  installOpenFor: null
};

let demoToken = null;

const manager = new DownloadManager({
  onChange: (tasks) => {
    state.tasks = tasks;
    render();
  }
});

function render() {
  renderApp(state, actions);
}

function resetSession() {
  state.session = null;
  state.purchases = [];
  state.tasks = [];
  state.view = 'login';
  state.error = '';
  state.installOpenFor = null;
}

async function loadPurchases() {
  state.loading = true;
  state.error = '';
  render();
  try {
    const data = await api.purchases();
    state.purchases = data.purchases || [];
    state.userField = data.userField || state.userField;
  } catch (error) {
    state.error = error.message || 'Could not load your purchases.';
    if (error.status === 401) resetSession();
  } finally {
    state.loading = false;
    render();
  }
}

function findPurchase(orderId) {
  return state.purchases.find((item) => item.orderId === orderId) || null;
}

const actions = {
  setView(view) {
    state.view = view;
    state.installOpenFor = view === 'completed' ? state.installOpenFor : null;
    render();
  },

  async signIn(email, password) {
    if (state.authBusy) return;
    state.authBusy = true;
    state.error = '';
    render();
    try {
      await signInWithAccount(email.trim(), password);
      // onAccountChanged finishes the transition
    } catch (error) {
      state.error = describeAuthError(error);
    } finally {
      state.authBusy = false;
      render();
    }
  },

  async signOut() {
    try {
      if (state.demo) {
        demoToken = null;
        resetSession();
        render();
        toast('Signed out of the demo session.');
        return;
      }
      await signOutAccount();
      resetSession();
      render();
      toast('Signed out.');
    } catch (error) {
      toast(error.message || 'Could not sign out.', 'error');
    }
  },

  async demoLogin() {
    try {
      const data = await api.demoLogin();
      demoToken = data.token;
      state.session = data.user;
      state.demo = true;
      state.view = 'downloads';
      render();
      await loadPurchases();
      toast('Demo session started with sample purchases.');
    } catch (error) {
      toast(error.message || 'Demo mode is unavailable.', 'error');
    }
  },

  refresh() {
    return loadPurchases();
  },

  async resetPassword(email) {
    if (state.demo) {
      toast('Password reset is handled by TZSim Store, not in demo mode.', 'error');
      return;
    }
    try {
      await requestPasswordReset(email);
      toast('Password reset email sent.');
    } catch (error) {
      toast(describeAuthError(error), 'error');
    }
  },

  async download(purchase) {
    if (!purchase.downloadable) {
      toast(purchase.unavailableReason || 'This order is not approved for download.', 'error');
      return;
    }
    state.view = 'downloading';
    render();
    const task = await manager.start(purchase);
    if (task?.status === STATUS.completed) {
      toast(`${purchase.productName} downloaded and verified.`);
      state.view = 'completed';
      render();
    } else if (task?.status === STATUS.failed) {
      toast(task.error || 'Download failed.', 'error');
    }
  },

  async resume(orderId) {
    const task = await manager.resume(orderId);
    if (task?.status === STATUS.completed) {
      toast('Download completed and verified.');
      state.view = 'completed';
      render();
    } else if (task?.status === STATUS.failed) {
      toast(task.error || 'Download failed.', 'error');
    }
  },

  pause(orderId) {
    manager.pause(orderId);
    toast('Download paused.');
  },

  async cancel(orderId) {
    await manager.cancel(orderId);
    toast('Download cancelled and partial file removed.');
  },

  async verify(orderId) {
    try {
      const result = await manager.verify(orderId);
      if (result.match === 'match') toast('Integrity verified: SHA-256 matches the store record.');
      else if (result.match === 'mismatch') toast('Integrity mismatch — download the package again.', 'error');
      else toast(result.message || 'No published hash for this product, so integrity could not be confirmed.', 'error');
    } catch (error) {
      toast(error.message || 'Verification failed.', 'error');
    }
  },

  async saveCopy(orderId) {
    const task = manager.get(orderId);
    if (!task?.sink) {
      toast('The stored package is no longer available in this session.', 'error');
      return;
    }
    try {
      const result = await saveCopy(task.sink, task.fileName);
      toast(result.message, result.ok ? 'ok' : 'error');
    } catch (error) {
      toast(error.message || 'Could not save a copy.', 'error');
    }
  },

  toggleInstall(orderId) {
    state.installOpenFor = state.installOpenFor === orderId ? null : orderId;
    render();
  },

  async probeLaunch() {
    const result = await probeLaunch();
    state.launch = getLaunchRecord() || { ok: false, message: result.message };
    render();
    toast(result.message, result.ok ? 'ok' : 'error');
  },

  async openTrainz() {
    const result = await openTrainz();
    toast(result.message, result.ok ? 'ok' : 'error');
  }
};

export async function boot() {
  try {
    state.storage = await detectStorage();
    state.launch = getLaunchRecord();
    const config = await api.config();
    state.config = config;

    if (config.demo || config.demoMode || !config.firebase) {
      state.demo = true;
      setTokenProvider(async () => demoToken);
      state.view = 'login';
      render();
      return;
    }

    state.demo = false;
    await initFirebase(config.firebase);
    setTokenProvider(() => currentIdToken());

    onAccountChanged(async (user) => {
      if (!user) {
        resetSession();
        render();
        return;
      }
      state.session = {
        uid: user.uid,
        email: user.email || '',
        emailVerified: Boolean(user.emailVerified),
        displayName: user.displayName || ''
      };
      state.view = 'downloads';
      render();
      await loadPurchases();
    });
  } catch (error) {
    console.error(error);
    showBootError(
      `DANGER_ZONE_7 CLIENT could not start: ${error.message || 'unknown error'}. Check the server configuration and reload.`
    );
  }
}

export { formatBytes };
