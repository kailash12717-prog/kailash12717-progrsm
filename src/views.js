import { formatBytes } from './storage.js';
import { STATUS } from './downloader.js';
import { INSTALL_METHODS, TRAINZ_TARGET, launchStatusText } from './trainz.js';

const STORE_URL = 'https://tzsim-store.web.app/';

/** Tiny hyperscript helper - keeps the UI declarative without a framework. */
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key === 'text') element.textContent = value;
    else if (key === 'html') element.innerHTML = value;
    else if (key === 'dataset') Object.assign(element.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'disabled' || key === 'checked' || key === 'selected') element[key] = Boolean(value);
    else element.setAttribute(key, value);
  }
  for (const child of children.flat(4)) {
    if (child === undefined || child === null || child === false) continue;
    element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return element;
}

export function toast(message, kind = 'ok') {
  const region = document.getElementById('toast-region');
  if (!region) return;
  const node = h('div', { class: `toast toast--${kind}`, text: message });
  region.append(node);
  setTimeout(() => {
    node.style.opacity = '0';
    setTimeout(() => node.remove(), 300);
  }, 4200);
}

export function showBootError(message) {
  const app = document.getElementById('app');
  if (!app) return;
  app.replaceChildren(
    h('div', { class: 'screen' },
      h('div', { class: 'alert alert--warn', text: message })
    )
  );
}

/* ---------------------------------------------------------------- header */

function header(state, actions) {
  const session = state.session;
  return h('header', { class: 'app-header' },
    h('div', { class: 'brand-row' },
      h('div', { class: 'brand-badge', text: 'DZ7' }),
      h('div', {},
        h('div', { class: 'brand' },
          h('div', { class: 'brand-title', text: 'DANGER_ZONE_7 CLIENT' }),
          h('div', { class: 'brand-sub', text: 'YOUR PURCHASED TRAINZ CONTENT' })
        )
      )
    ),
    session
      ? h('button', { class: 'header-action', type: 'button', onclick: () => actions.signOut(), text: 'Sign out' })
      : h('a', { class: 'header-action', href: STORE_URL, target: '_blank', rel: 'noopener', text: 'Store' })
  );
}

function tabbar(state, actions) {
  const tabs = [
    { id: 'downloads', label: 'Downloads' },
    { id: 'downloading', label: 'Downloading' },
    { id: 'completed', label: 'Completed' },
    { id: 'account', label: 'Account' }
  ];
  return h('nav', { class: 'tabbar', role: 'tablist' },
    tabs.map((tab) =>
      h('button', {
        type: 'button',
        role: 'tab',
        class: 'tab',
        'aria-selected': state.view === tab.id ? 'true' : 'false',
        dataset: { active: state.view === tab.id ? 'true' : 'false' },
        onclick: () => actions.setView(tab.id)
      }, tab.label)
    )
  );
}

/* ----------------------------------------------------------------- login */

function loginScreen(state, actions) {
  const busy = state.authBusy;
  return h('div', { class: 'screen' },
    h('div', { class: 'login-wrap' },
      h('div', { class: 'login-hero' },
        h('div', { class: 'login-mark', text: 'DANGER_ZONE_7' }),
        h('h1', { class: 'login-title', text: 'DANGER_ZONE_7 CLIENT' }),
        h('p', { class: 'login-sub', text: 'YOUR PURCHASED TRAINZ CONTENT' }),
        h('p', { class: 'login-note', text: 'Sign in with the account you already use on TZSim Store. This client creates no new account and stores no payment details.' })
      ),
      state.demo
        ? h('div', { class: 'alert alert--warn' },
            h('strong', { text: 'Demo mode. ' }),
            'No Firebase configuration is active, so only clearly-labelled sample purchases are available. Real orders are never shown or approved in demo mode.'
          )
        : null,
      state.error ? h('div', { class: 'alert alert--warn', text: state.error }) : null,
      h('form', {
        class: 'login-form',
        onsubmit: (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          actions.signIn(String(data.get('email') || ''), String(data.get('password') || ''));
        }
      },
        h('label', { class: 'field' },
          h('span', { text: 'TZSim Store email' }),
          h('input', {
            type: 'email',
            name: 'email',
            autocomplete: 'username',
            inputmode: 'email',
            required: true,
            placeholder: 'you@example.com'
          })
        ),
        h('label', { class: 'field' },
          h('span', { text: 'Password' }),
          h('input', {
            type: 'password',
            name: 'password',
            autocomplete: 'current-password',
            required: true,
            placeholder: 'Your existing password'
          })
        ),
        h('button', { class: 'btn btn--primary btn--block', type: 'submit', disabled: busy },
          busy ? h('span', { class: 'spin' }) : 'Sign in',
          busy ? ' Signing in…' : ''
        )
      ),
      h('div', { class: 'btn-row' },
        h('button', {
          class: 'btn btn--ghost btn--sm',
          type: 'button',
          onclick: () => {
            const email = document.querySelector('input[name="email"]')?.value?.trim();
            if (!email) return toast('Enter your email address first.', 'error');
            actions.resetPassword(email);
          },
          text: 'Reset password'
        }),
        h('a', { class: 'btn btn--ghost btn--sm', href: STORE_URL, target: '_blank', rel: 'noopener', text: 'Create account on TZSim Store' })
      ),
      state.demo
        ? h('button', { class: 'btn btn--block', type: 'button', onclick: () => actions.demoLogin(), text: 'Enter demo mode' })
        : null,
      h('p', { class: 'tiny muted', text: 'Accounts, orders, payments and approvals stay on tzsim-store.web.app. This app only reads your approved purchases.' })
    )
  );
}

/* ------------------------------------------------------------- purchases */

function productMedia(purchase) {
  if (purchase.imageUrl) {
    return h('div', { class: 'product-media' },
      h('img', { src: purchase.imageUrl, alt: purchase.productName, loading: 'lazy', referrerpolicy: 'no-referrer' })
    );
  }
  const initials = String(purchase.category || purchase.productName || 'TZ')
    .split(/[\s-]+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
  return h('div', { class: 'product-media' },
    h('span', { class: 'product-media-mark', text: initials })
  );
}

function statusChip(purchase) {
  if (purchase.downloadable) return h('span', { class: 'chip chip--green', text: 'Ready to download' });
  return h('span', { class: 'chip chip--amber', text: purchase.statusLabel || 'Pending' });
}

function productCard(purchase, state, actions) {
  const task = state.tasks.find((item) => item.orderId === purchase.orderId);
  const percent = task && task.total ? Math.min(100, (task.received / task.total) * 100) : 0;

  return h('article', { class: 'card product' },
    productMedia(purchase),
    h('div', { class: 'product-body' },
      h('div', { class: 'media-badges' },
        purchase.category ? h('span', { class: 'chip chip--blue', text: purchase.category }) : null,
        purchase.version ? h('span', { class: 'chip chip--purple', text: `v${purchase.version}` }) : null,
        statusChip(purchase)
      ),
      h('h3', { class: 'product-title', text: purchase.productName }),
      purchase.description ? h('p', { class: 'tiny muted', text: purchase.description }) : null,
      h('div', { class: 'meta' },
        h('span', { text: purchase.fileSizeText || (purchase.fileSizeBytes ? formatBytes(purchase.fileSizeBytes) : 'Size on request') }),
        h('span', { text: purchase.purchasedAt ? `Ordered ${formatDate(purchase.purchasedAt)}` : 'Order approved' }),
        purchase.orderId ? h('span', { text: `#${purchase.orderId}` }) : null
      ),
      task && task.status !== STATUS.idle
        ? h('div', { class: 'progress' },
            h('div', {
              class: `progress-bar${task.status === STATUS.paused ? ' progress-bar--paused' : ''}${task.status === STATUS.failed ? ' progress-bar--error' : ''}${task.status === STATUS.completed ? ' progress-bar--done' : ''}`,
              style: `width:${task.status === STATUS.completed ? 100 : percent.toFixed(1)}%`
            }),
            h('div', { class: 'progress-meta' },
              h('span', { text: taskLabel(task) }),
              h('span', { text: task.total ? `${formatBytes(task.received)} / ${formatBytes(task.total)}` : formatBytes(task.received) })
            )
          )
        : null,
      purchase.downloadable
        ? h('button', {
            class: 'btn btn--primary btn--block',
            type: 'button',
            disabled: Boolean(task && [STATUS.downloading, STATUS.authorizing, STATUS.verifying].includes(task.status)),
            onclick: () => actions.download(purchase),
            text: task && task.status === STATUS.paused ? 'RESUME DOWNLOAD' : 'DOWNLOAD'
          })
        : h('div', { class: 'alert alert--info', text: purchase.unavailableReason || 'This order is not approved for download yet.' })
    )
  );
}

function downloadsScreen(state, actions) {
  const items = state.purchases;
  return h('div', { class: 'screen' },
    h('div', { class: 'screen-head' },
      h('h2', { class: 'section-title', text: 'My Downloads' }),
      h('button', {
        class: 'btn btn--ghost btn--sm',
        type: 'button',
        onclick: () => actions.refresh(),
        disabled: state.loading,
        text: state.loading ? 'Refreshing…' : 'Refresh'
      })
    ),
    h('p', { class: 'tiny muted', text: 'Approved orders appear here automatically after the store administrator approves them.' }),
    state.error ? h('div', { class: 'alert alert--warn', text: state.error }) : null,
    state.loading && !items.length
      ? h('div', { class: 'list' }, [0, 1, 2].map(() => h('div', { class: 'card skeleton', text: ' ' })))
      : null,
    !state.loading && !items.length
      ? h('div', { class: 'empty' },
          h('p', { text: 'No approved purchases yet.' }),
          h('p', { class: 'tiny muted', text: 'Order a route or add-on on TZSim Store. Once the administrator approves your payment, it appears here.' }),
          h('a', { class: 'btn btn--primary', href: STORE_URL, target: '_blank', rel: 'noopener', text: 'Open TZSim Store' })
        )
      : null,
    h('div', { class: 'list' }, items.map((purchase) => productCard(purchase, state, actions)))
  );
}

/* ----------------------------------------------------------- downloading */

function taskLabel(task) {
  switch (task.status) {
    case STATUS.authorizing:
      return 'Authorising…';
    case STATUS.downloading:
      return 'Downloading';
    case STATUS.paused:
      return 'Paused';
    case STATUS.verifying:
      return 'Verifying SHA-256…';
    case STATUS.completed:
      return 'Completed';
    case STATUS.failed:
      return 'Failed';
    default:
      return 'Queued';
  }
}

function downloadCard(task, state, actions) {
  const percent = task.total ? Math.min(100, (task.received / task.total) * 100) : 0;
  const eta = task.speed > 0 && task.total ? Math.max(0, (task.total - task.received) / task.speed) : 0;

  return h('article', { class: 'card card-pad stack' },
    h('div', { class: 'media-badges' },
      h('span', { class: 'chip chip--blue', text: taskLabel(task) }),
      task.version ? h('span', { class: 'chip chip--purple', text: `v${task.version}` }) : null,
      task.integrity === 'verified' ? h('span', { class: 'chip chip--green', text: 'SHA-256 verified' }) : null
    ),
    h('h3', { class: 'product-title', text: task.productName }),
    h('div', { class: 'progress' },
      h('div', {
        class: `progress-bar${task.status === STATUS.paused ? ' progress-bar--paused' : ''}${task.status === STATUS.failed ? ' progress-bar--error' : ''}${task.status === STATUS.completed ? ' progress-bar--done' : ''}`,
        style: `width:${task.status === STATUS.completed ? 100 : percent.toFixed(1)}%`
      }),
      h('div', { class: 'progress-meta' },
        h('span', { text: `${percent.toFixed(1)}%` }),
        h('span', { text: task.total ? `${formatBytes(task.received)} / ${formatBytes(task.total)}` : formatBytes(task.received) })
      )
    ),
    h('div', { class: 'stat-grid' },
      h('div', { class: 'stat' },
        h('span', { class: 'stat-label', text: 'Speed' }),
        h('span', { class: 'stat-value', text: task.speed > 0 ? `${formatBytes(task.speed)}/s` : '—' })
      ),
      h('div', { class: 'stat' },
        h('span', { class: 'stat-label', text: 'Remaining' }),
        h('span', { class: 'stat-value', text: eta > 0 ? formatDuration(eta) : '—' })
      ),
      h('div', { class: 'stat' },
        h('span', { class: 'stat-label', text: 'Stored in' }),
        h('span', { class: 'stat-value', text: task.sink?.label || '—' })
      )
    ),
    task.error ? h('div', { class: 'alert alert--warn', text: task.error }) : null,
    h('div', { class: 'btn-row' },
      task.status === STATUS.downloading
        ? h('button', { class: 'btn btn--sm', type: 'button', onclick: () => actions.pause(task.orderId), text: 'Pause' })
        : null,
      task.status === STATUS.paused || task.status === STATUS.failed
        ? h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: () => actions.resume(task.orderId), text: 'Resume' })
        : null,
      h('button', { class: 'btn btn--danger btn--sm', type: 'button', onclick: () => actions.cancel(task.orderId), text: 'Cancel' })
    )
  );
}

function downloadingScreen(state, actions) {
  const active = state.tasks.filter((task) => task.status !== STATUS.completed);
  const done = state.tasks.filter((task) => task.status === STATUS.completed);
  return h('div', { class: 'screen' },
    h('div', { class: 'screen-head' },
      h('h2', { class: 'section-title', text: 'Downloading' }),
      state.storage ? h('span', { class: 'chip chip--blue', text: state.storage.label }) : null
    ),
    state.storage?.note ? h('p', { class: 'tiny muted', text: state.storage.note }) : null,
    !state.tasks.length
      ? h('div', { class: 'empty' },
          h('p', { text: 'Nothing is downloading.' }),
          h('p', { class: 'tiny muted', text: 'Open My Downloads and tap DOWNLOAD on an approved product.' })
        )
      : null,
    h('div', { class: 'list' }, active.map((task) => downloadCard(task, state, actions))),
    done.length
      ? h('div', {},
          h('h3', { class: 'section-title', text: 'Finished in this session' }),
          h('div', { class: 'list' }, done.map((task) => downloadCard(task, state, actions)))
        )
      : null
  );
}

/* ------------------------------------------------------------- completed */

function completedScreen(state, actions) {
  const completed = state.tasks.filter((task) => task.status === STATUS.completed);
  const openInstall = state.installOpenFor;

  return h('div', { class: 'screen' },
    h('h2', { class: 'section-title', text: 'Completed' }),
    !completed.length
      ? h('div', { class: 'empty' },
          h('p', { text: 'No completed downloads yet.' }),
          h('p', { class: 'tiny muted', text: 'Verified packages appear here with their version, integrity result and installation handoff.' })
        )
      : null,
    h('div', { class: 'list' },
      completed.map((task) =>
        h('article', { class: 'card card-pad stack' },
          h('div', { class: 'media-badges' },
            h('span', { class: 'chip chip--green', text: 'Downloaded' }),
            task.version ? h('span', { class: 'chip chip--purple', text: `v${task.version}` }) : null,
            h('span', {
              class: `chip ${task.integrity === 'verified' ? 'chip--green' : task.integrity === 'mismatch' ? 'chip--red' : 'chip--amber'}`,
              text: task.integrity === 'verified' ? 'SHA-256 verified' : task.integrity === 'mismatch' ? 'Integrity failed' : 'Integrity unverified'
            })
          ),
          h('h3', { class: 'product-title', text: task.productName }),
          h('div', { class: 'kv' },
            h('span', { class: 'row-label', text: 'File' }),
            h('span', { class: 'row-value', text: task.fileName })
          ),
          h('div', { class: 'kv' },
            h('span', { class: 'row-label', text: 'Size' }),
            h('span', { class: 'row-value', text: formatBytes(task.received) })
          ),
          h('div', { class: 'kv' },
            h('span', { class: 'row-label', text: 'SHA-256' }),
            h('span', { class: 'row-value tiny', text: task.digest || '—' })
          ),
          task.integrityMessage ? h('p', { class: 'tiny muted', text: task.integrityMessage }) : null,
          h('div', { class: 'btn-row' },
            h('button', { class: 'btn btn--sm', type: 'button', onclick: () => actions.verify(task.orderId), text: 'Verify again' }),
            h('button', { class: 'btn btn--sm', type: 'button', onclick: () => actions.saveCopy(task.orderId), text: 'Save copy' }),
            h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: () => actions.toggleInstall(task.orderId), text: 'Install options' }),
            state.launch?.ok
              ? h('button', { class: 'btn btn--sm', type: 'button', onclick: () => actions.openTrainz(), text: 'Open Trainz' })
              : null
          ),
          openInstall === task.orderId ? installSheet(state, actions) : null
        )
      )
    ),
    h('div', { class: 'alert alert--info' },
      h('strong', { text: 'Compatibility: ' }),
      `${TRAINZ_TARGET}. Automatic installation into Trainz is not claimed by this client — it hands the verified ZIP to you and walks you through the supported import steps.`
    )
  );
}

function installSheet(state, actions) {
  return h('div', { class: 'stack' },
    h('h4', { class: 'section-title', text: 'Installation handoff' }),
    INSTALL_METHODS.map((method) =>
      h('div', { class: 'card card-pad stack' },
        h('strong', { text: method.title }),
        h('p', { class: 'tiny muted', text: method.summary }),
        h('ol', { class: 'steps' }, method.steps.map((step) => h('li', { text: step }))),
        method.unverified ? h('p', { class: 'tiny', text: 'Unverified on your device build — confirm once and note the result.' }) : null
      )
    ),
    h('div', { class: 'card card-pad stack' },
      h('strong', { text: 'Open Trainz' }),
      h('p', { class: 'tiny muted', text: launchStatusText(state.launch) }),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--sm', type: 'button', onclick: () => actions.probeLaunch(), text: 'Check launch method' }),
        state.launch?.ok
          ? h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: () => actions.openTrainz(), text: 'Open Trainz' })
          : null
      )
    )
  );
}

/* --------------------------------------------------------------- account */

function accountScreen(state, actions) {
  const session = state.session || {};
  return h('div', { class: 'screen' },
    h('h2', { class: 'section-title', text: 'Account' }),
    h('div', { class: 'card card-pad stack' },
      h('div', { class: 'kv' },
        h('span', { class: 'row-label', text: 'Signed in as' }),
        h('span', { class: 'row-value', text: session.email || session.uid || '—' })
      ),
      h('div', { class: 'kv' },
        h('span', { class: 'row-label', text: 'Customer ID' }),
        h('span', { class: 'row-value tiny', text: session.uid || '—' })
      ),
      h('div', { class: 'kv' },
        h('span', { class: 'row-label', text: 'Account source' }),
        h('span', { class: 'row-value', text: state.demo ? 'Demo session (sample data)' : 'TZSim Store · Firebase Authentication' })
      ),
      h('div', { class: 'kv' },
        h('span', { class: 'row-label', text: 'Approved purchases' }),
        h('span', { class: 'row-value', text: String(state.purchases.filter((p) => p.downloadable).length) })
      ),
      h('div', { class: 'kv' },
        h('span', { class: 'row-label', text: 'Account status' }),
        h('span', { class: 'row-value', text: session.emailVerified ? 'Email verified' : 'Active (email not verified on the website)' })
      ),
      h('div', { class: 'kv' },
        h('span', { class: 'row-label', text: 'Download storage' }),
        h('span', { class: 'row-value', text: state.storage?.label || '—' })
      ),
      state.storage?.note ? h('p', { class: 'tiny muted', text: state.storage.note }) : null,
      h('button', { class: 'btn btn--block', type: 'button', onclick: () => actions.signOut(), text: 'Log out' })
    ),
    h('div', { class: 'card card-pad stack' },
      h('strong', { text: 'Trainz Simulator' }),
      h('p', { class: 'tiny muted', text: `Target: ${TRAINZ_TARGET}` }),
      h('p', { class: 'tiny muted', text: launchStatusText(state.launch) }),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--sm', type: 'button', onclick: () => actions.probeLaunch(), text: 'Check launch method' }),
        state.launch?.ok
          ? h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: () => actions.openTrainz(), text: 'Open Trainz' })
          : null
      )
    ),
    h('div', { class: 'card card-pad stack' },
      h('strong', { text: 'Backend' }),
      h('p', { class: 'tiny muted', text: `Firestore owner field: ${state.userField || 'userId'}` }),
      h('p', { class: 'tiny muted', text: 'Purchases, payments and approvals stay on TZSim Store. This client verifies every order on the server before authorising a download.' }),
      h('a', { class: 'btn btn--ghost btn--sm', href: STORE_URL, target: '_blank', rel: 'noopener', text: 'Open TZSim Store' })
    )
  );
}

/* ------------------------------------------------------------------ misc */

export function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

export function renderApp(state, actions) {
  const root = document.getElementById('app');
  const screen =
    state.view === 'login'
      ? loginScreen(state, actions)
      : state.view === 'downloads'
        ? downloadsScreen(state, actions)
        : state.view === 'downloading'
          ? downloadingScreen(state, actions)
          : state.view === 'completed'
            ? completedScreen(state, actions)
            : accountScreen(state, actions);

  root.replaceChildren(
    header(state, actions),
    state.demo && state.view !== 'login'
      ? h('div', { class: 'alert alert--warn', text: 'Demo mode: sample purchases only. Configure Firebase to read real approved orders.' })
      : null,
    screen,
    state.view === 'login' ? null : tabbar(state, actions)
  );
}
