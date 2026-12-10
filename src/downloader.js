import { api } from './api.js';
import { Sha256 } from './sha256.js';
import { createSink, existingSize } from './storage.js';

export const STATUS = {
  idle: 'idle',
  authorizing: 'authorizing',
  downloading: 'downloading',
  paused: 'paused',
  verifying: 'verifying',
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled'
};

const MAX_RETRIES = 3;
const EMIT_INTERVAL = 120;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Download engine.
 *
 * - streams bytes straight to storage (never into a JS string)
 * - hashes while streaming, so a 5 GB package costs one pass
 * - resumes with HTTP Range from the byte already stored
 * - re-authorises when the short-lived grant expires mid-transfer
 * - retries transient network failures with backoff
 */
export class DownloadManager {
  constructor({ onChange } = {}) {
    this.tasks = new Map();
    this.onChange = onChange || (() => {});
    this.lastEmit = 0;
  }

  get(orderId) {
    return this.tasks.get(orderId) || null;
  }

  list() {
    return [...this.tasks.values()];
  }

  emit(force = false) {
    const now = Date.now();
    if (!force && now - this.lastEmit < EMIT_INTERVAL) return;
    this.lastEmit = now;
    this.onChange(this.list());
  }

  #task(purchase) {
    const existing = this.tasks.get(purchase.orderId);
    if (existing) return existing;
    const task = {
      orderId: purchase.orderId,
      productName: purchase.productName,
      fileName: purchase.fileName || `${purchase.productName || 'package'}.zip`,
      version: purchase.version || '',
      expectedSha256: purchase.expectedSha256 || '',
      status: STATUS.idle,
      received: 0,
      total: Number(purchase.fileSizeBytes) || 0,
      speed: 0,
      digest: '',
      integrity: 'pending',
      integrityMessage: '',
      error: '',
      attempts: 0,
      sink: null,
      hasher: new Sha256(),
      grant: null,
      controller: null,
      pauseRequested: false,
      cancelRequested: false,
      startedAt: 0,
      completedAt: 0
    };
    this.tasks.set(task.orderId, task);
    return task;
  }

  async start(purchase) {
    const task = this.#task(purchase);
    if (task.status === STATUS.downloading || task.status === STATUS.verifying) return task;
    task.pauseRequested = false;
    task.cancelRequested = false;
    task.error = '';
    task.attempts = 0;
    task.status = STATUS.authorizing;
    this.emit(true);
    await this.#run(task);
    return task;
  }

  async resume(orderId) {
    const task = this.tasks.get(orderId);
    if (!task) return null;
    task.pauseRequested = false;
    task.cancelRequested = false;
    task.error = '';
    task.attempts = 0;
    task.status = STATUS.downloading;
    this.emit(true);
    await this.#run(task);
    return task;
  }

  pause(orderId) {
    const task = this.tasks.get(orderId);
    if (!task) return;
    task.pauseRequested = true;
    task.controller?.abort();
    task.status = STATUS.paused;
    task.speed = 0;
    this.emit(true);
  }

  async cancel(orderId) {
    const task = this.tasks.get(orderId);
    if (!task) return;
    task.cancelRequested = true;
    task.controller?.abort();
    task.speed = 0;
    task.status = STATUS.cancelled;
    try {
      await task.sink?.remove();
    } catch {
      /* storage already clean */
    }
    this.tasks.delete(orderId);
    this.emit(true);
  }

  /** Re-reads the stored package and re-checks its SHA-256 against the backend. */
  async verify(orderId) {
    const task = this.tasks.get(orderId);
    if (!task?.sink) throw new Error('No stored package to verify.');
    task.status = STATUS.verifying;
    task.integrity = 'pending';
    this.emit(true);
    const hasher = new Sha256();
    let bytes = 0;
    await task.sink.readChunks(async (chunk) => {
      hasher.update(chunk);
      bytes += chunk.byteLength;
    });
    const digest = hasher.digestHex();
    task.digest = digest;
    task.received = bytes;
    const result = await api.verifyDigest(orderId, digest);
    task.integrity = result.match === 'match' ? 'verified' : result.match === 'mismatch' ? 'mismatch' : 'unverified';
    task.integrityMessage = result.message || '';
    task.expectedSha256 = result.expectedSha256 || task.expectedSha256;
    task.status = task.integrity === 'mismatch' ? STATUS.failed : STATUS.completed;
    if (task.integrity === 'mismatch') task.error = result.message || 'Integrity check failed.';
    this.emit(true);
    return { digest, ...result };
  }

  async #authorize(task) {
    const grant = await api.authorizeDownload(task.orderId);
    task.grant = { ...grant, expiresAt: Number(grant.expiresAt) || Date.now() + 300_000 };
    if (grant.fileSizeBytes) task.total = Number(grant.fileSizeBytes);
    if (grant.fileName) task.fileName = grant.fileName;
    if (grant.expectedSha256) task.expectedSha256 = grant.expectedSha256;
    if (grant.version) task.version = grant.version;
    return task.grant;
  }

  async #ensureSink(task) {
    if (task.sink) return;
    const stored = await existingSize(task.orderId).catch(() => 0);
    const resumeFrom = stored > 0 && (!task.total || stored <= task.total) ? stored : 0;
    if (resumeFrom > 0) {
      // Bytes survived a reload: hash them first so the final digest covers the whole file.
      const probe = await createSink({ key: task.orderId, fileName: task.fileName, expectedSize: task.total, resumeFrom });
      const hasher = new Sha256();
      let counted = 0;
      await probe.readChunks(async (chunk) => {
        hasher.update(chunk);
        counted += chunk.byteLength;
      });
      if (counted === resumeFrom) {
        task.hasher = hasher;
        task.received = resumeFrom;
        task.sink = probe;
        return;
      }
      await probe.remove();
    }
    task.sink = await createSink({
      key: task.orderId,
      fileName: task.fileName,
      expectedSize: task.total,
      resumeFrom: 0
    });
  }

  async #run(task) {
    try {
      await this.#authorize(task);
      await this.#ensureSink(task);
    } catch (error) {
      task.status = STATUS.failed;
      task.error = error.message || 'Could not start this download.';
      this.emit(true);
      return;
    }

    task.status = STATUS.downloading;
    task.startedAt = task.startedAt || Date.now();
    this.emit(true);

    for (;;) {
      if (task.cancelRequested) return;
      if (task.pauseRequested) {
        task.status = STATUS.paused;
        task.speed = 0;
        this.emit(true);
        return;
      }

      try {
        const needsGrant = !task.grant || Date.now() > task.grant.expiresAt - 30_000;
        if (needsGrant) await this.#authorize(task);

        const token = await api.authToken();
        if (!token) throw new Error('Session expired. Sign in again to continue.');

        const headers = { authorization: `Bearer ${token}` };
        if (task.received > 0) headers.range = `bytes=${task.received}-`;

        task.controller = new AbortController();
        const response = await fetch(task.grant.downloadPath, {
          headers,
          signal: task.controller.signal
        });

        if (response.status === 401 || response.status === 403) {
          task.grant = null;
          task.attempts += 1;
          if (task.attempts > MAX_RETRIES) throw new Error('Download authorisation was refused. Refresh your purchases and try again.');
          continue;
        }
        if (!response.ok && response.status !== 206) {
          let message = `Download failed (HTTP ${response.status}).`;
          try {
            const body = await response.json();
            if (body?.error) message = body.error;
          } catch {
            /* non-JSON error body */
          }
          throw new Error(message);
        }

        if (response.status === 200 && task.received > 0) {
          // Server ignored the Range request; restart cleanly instead of corrupting the file.
          await task.sink.remove();
          task.sink = await createSink({ key: task.orderId, fileName: task.fileName, expectedSize: task.total, resumeFrom: 0 });
          task.hasher = new Sha256();
          task.received = 0;
        }

        const length = Number(response.headers.get('content-length') || 0);
        if (!task.total && length) task.total = task.received + length;
        const acceptRanges = response.headers.get('accept-ranges') || '';

        await this.#consume(task, response);

        if (task.cancelRequested || task.pauseRequested) {
          task.status = task.pauseRequested ? STATUS.paused : STATUS.cancelled;
          task.speed = 0;
          this.emit(true);
          return;
        }

        if (task.total && task.received >= task.total) break;
        if (!task.total) break;

        // Short read without an error: try to continue from where we are.
        task.attempts += 1;
        if (task.attempts > MAX_RETRIES) {
          throw new Error(
            acceptRanges.includes('bytes')
              ? 'The server stopped sending data. Try Resume.'
              : 'This server does not support resuming, so the download must restart.'
          );
        }
        await sleep(600 * task.attempts);
      } catch (error) {
        if (task.controller?.signal.aborted && (task.pauseRequested || task.cancelRequested)) {
          task.status = task.pauseRequested ? STATUS.paused : STATUS.cancelled;
          task.speed = 0;
          this.emit(true);
          return;
        }
        task.attempts += 1;
        if (task.attempts <= MAX_RETRIES) {
          this.emit(true);
          await sleep(800 * task.attempts);
          continue;
        }
        task.status = STATUS.failed;
        task.speed = 0;
        task.error = error.message || 'Download failed.';
        this.emit(true);
        return;
      }
    }

    await this.#finalize(task);
  }

  async #consume(task, response) {
    const reader = response.body.getReader();
    let windowStart = Date.now();
    let windowBytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (task.pauseRequested || task.cancelRequested) {
        try {
          await reader.cancel();
        } catch {
          /* stream already closed */
        }
        return;
      }
      await task.sink.write(value, task.received);
      task.hasher.update(value);
      task.received += value.byteLength;
      windowBytes += value.byteLength;
      const now = Date.now();
      if (now - windowStart >= 500) {
        task.speed = (windowBytes * 1000) / (now - windowStart);
        windowStart = now;
        windowBytes = 0;
        this.emit();
      }
    }
    task.speed = 0;
    this.emit(true);
  }

  async #finalize(task) {
    task.status = STATUS.verifying;
    this.emit(true);
    try {
      await task.sink.close();
      const digest = task.hasher.digestHex();
      task.digest = digest;
      const result = await api.verifyDigest(task.orderId, digest);
      task.integrity = result.match === 'match' ? 'verified' : result.match === 'mismatch' ? 'mismatch' : 'unverified';
      task.integrityMessage = result.message || '';
      if (result.expectedSha256) task.expectedSha256 = result.expectedSha256;
      if (task.integrity === 'mismatch') {
        task.status = STATUS.failed;
        task.error = result.message || 'Package integrity check failed. Download it again.';
      } else {
        task.status = STATUS.completed;
        task.completedAt = Date.now();
        task.attempts = 0;
      }
    } catch (error) {
      task.status = STATUS.failed;
      task.error = error.message || 'Could not verify the package.';
    }
    this.emit(true);
  }
}
