/**
 * Where downloaded packages are written.
 *
 * A 5 GB package cannot live in a JavaScript string or a base64 blob, so the
 * app streams bytes into the best storage the platform offers:
 *
 *   native  - Capacitor Filesystem (Android app document folder)
 *   opfs    - Origin Private File System (browser private storage, chunked)
 *   memory  - last resort, size-limited, clearly reported to the customer
 */
export const MEMORY_LIMIT = 300 * 1024 * 1024;

export function isNativePlatform() {
  const capacitor = globalThis.Capacitor;
  return Boolean(capacitor?.isNativePlatform?.() ?? capacitor?.isNative);
}

// Capacitor plugins only exist in the Android build. A variable specifier keeps
// the web bundle resolvable and throws a normal error when the plugin is absent.
const FILESYSTEM_SPECIFIER = '@capacitor/filesystem';

async function loadCapacitorFilesystem() {
  return import(/* @vite-ignore */ FILESYSTEM_SPECIFIER);
}

export function formatBytes(bytes, digits = 1) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toFixed(size >= 100 ? 0 : digits)} ${units[index]}`;
}

function opfsSupported() {
  return Boolean(globalThis.navigator?.storage?.getDirectory);
}

export async function detectStorage() {
  if (isNativePlatform()) {
    return {
      kind: 'native',
      label: 'Device storage (app folder)',
      persistent: true,
      note: 'Packages are written inside the app document folder.'
    };
  }
  if (opfsSupported()) {
    let persistent = false;
    try {
      persistent = (await navigator.storage.persisted?.()) === true;
    } catch {
      persistent = false;
    }
    return {
      kind: 'opfs',
      label: persistent ? 'Browser private storage (persistent)' : 'Browser private storage',
      persistent,
      note: persistent
        ? 'The browser has granted persistent storage.'
        : 'The browser may reclaim space under pressure. Keep the app open until Trainz has the package, or save a copy to device storage.'
    };
  }
  return {
    kind: 'memory',
    label: 'Temporary memory (limited)',
    persistent: false,
    note: `This browser exposes no private file storage. Downloads are limited to ${formatBytes(MEMORY_LIMIT)}.`
  };
}

async function openFileHandle(key) {
  const root = await navigator.storage.getDirectory();
  return root.getFileHandle(`${key}.zip`, { create: true });
}

/** Bytes already stored for this key, so an interrupted download can resume. */
export async function existingSize(key) {
  if (isNativePlatform()) {
    try {
      const { Filesystem, Directory } = await loadCapacitorFilesystem();
      const stat = await Filesystem.stat({ path: `dangerzone7/${key}.zip`, directory: Directory.Data });
      return Number(stat.size) || 0;
    } catch {
      return 0;
    }
  }
  if (opfsSupported()) {
    try {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle(`${key}.zip`);
      const file = await handle.getFile();
      return Number(file.size) || 0;
    } catch {
      return 0;
    }
  }
  return 0;
}

export async function createSink({ key, fileName, expectedSize = 0, resumeFrom = 0 }) {
  const kind = (await detectStorage()).kind;

  if (kind === 'opfs') {
    const handle = await openFileHandle(key);
    const writable = await handle.createWritable(
      resumeFrom > 0 ? { keepExistingData: true } : undefined
    );
    let written = resumeFrom;
    let closed = false;
    return {
      key,
      kind,
      fileName,
      label: 'Browser private storage',
      get size() {
        return written;
      },
      async write(chunk, position) {
        await writable.write({ type: 'write', position, data: chunk });
        written = position + chunk.byteLength;
      },
      async close() {
        if (!closed) {
          closed = true;
          await writable.close();
        }
      },
      async readChunks(onChunk) {
        const file = await handle.getFile();
        const reader = file.stream().getReader();
        let total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          await onChunk(value, total);
        }
        return total;
      },
      async remove() {
        if (!closed) {
          closed = true;
          try {
            await writable.close();
          } catch {
            /* already closed */
          }
        }
        try {
          const root = await navigator.storage.getDirectory();
          await root.removeEntry(`${key}.zip`);
        } catch {
          /* already gone */
        }
      },
      async blobUrl() {
        const file = await handle.getFile();
        return URL.createObjectURL(file);
      },
      async file() {
        return handle.getFile();
      }
    };
  }

  if (kind === 'native') {
    const { Filesystem, Directory } = await loadCapacitorFilesystem();
    const path = `dangerzone7/${key}.zip`;
    if (resumeFrom === 0) {
      await Filesystem.writeFile({ path, data: '', directory: Directory.Data, recursive: true });
    }
    let written = resumeFrom;
    return {
      key,
      kind,
      fileName,
      label: 'Device storage',
      get size() {
        return written;
      },
      async write(chunk, position) {
        await Filesystem.appendFile({
          path,
          data: toBase64(chunk),
          directory: Directory.Data
        });
        written = position + chunk.byteLength;
      },
      async close() {
        /* appendFile persists immediately */
      },
      async readChunks(onChunk) {
        const stat = await Filesystem.stat({ path, directory: Directory.Data });
        const chunkSize = 4 * 1024 * 1024;
        let total = 0;
        while (total < stat.size) {
          const result = await Filesystem.readFile({
            path,
            directory: Directory.Data,
            offset: total,
            length: Math.min(chunkSize, stat.size - total)
          });
          const bytes = fromBase64(result.data);
          total += bytes.byteLength;
          await onChunk(bytes, total);
        }
        return total;
      },
      async remove() {
        try {
          await Filesystem.deleteFile({ path, directory: Directory.Data });
        } catch {
          /* already gone */
        }
      },
      async file() {
        return null;
      }
    };
  }

  if (expectedSize > MEMORY_LIMIT) {
    throw new Error(
      `This browser cannot store ${formatBytes(expectedSize)} of data. Install the Android app or use a browser with private file storage.`
    );
  }

  const chunks = [];
  let written = resumeFrom;
  return {
    key,
    kind: 'memory',
    fileName,
    label: 'Temporary memory',
    get size() {
      return written;
    },
    async write(chunk, position) {
      if (position !== written) throw new Error('Memory sink requires sequential writes.');
      chunks.push(chunk);
      written += chunk.byteLength;
      if (written > MEMORY_LIMIT) throw new Error('Temporary memory limit reached.');
    },
    async close() {},
    async readChunks(onChunk) {
      let total = 0;
      for (const chunk of chunks) {
        total += chunk.byteLength;
        await onChunk(chunk, total);
      }
      return total;
    },
    async remove() {
      chunks.length = 0;
      written = 0;
    },
    async blobUrl() {
      return URL.createObjectURL(new Blob(chunks, { type: 'application/zip' }));
    },
    async file() {
      return new File(chunks, fileName, { type: 'application/zip' });
    }
  };
}

function toBase64(bytes) {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function fromBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Lets the customer keep the verified package outside app-private storage
 * (needed to hand it to Trainz or to move it to a microSD card).
 */
export async function saveCopy(sink, fileName) {
  if (sink.kind === 'native') {
    const { Filesystem, Directory } = await loadCapacitorFilesystem();
    const result = await Filesystem.copy({
      from: `dangerzone7/${sink.key}.zip`,
      to: `Download/${fileName}`,
      directory: Directory.Data,
      toDirectory: Directory.ExternalStorage
    });
    return { ok: true, message: `Saved to device storage (${result.uri}).` };
  }

  const file = await sink.file();
  if (!file) return { ok: false, message: 'This platform cannot export the file.' };

  if (globalThis.showSaveFilePicker) {
    try {
      const handle = await globalThis.showSaveFilePicker({
        suggestedName: fileName,
        types: [{ description: 'ZIP package', accept: { 'application/zip': ['.zip'] } }]
      });
      const writable = await handle.createWritable();
      await file.stream().pipeTo(writable);
      return { ok: true, message: `Saved as ${handle.name}.` };
    } catch (error) {
      if (error?.name === 'AbortError') return { ok: false, message: 'Save cancelled.' };
    }
  }

  try {
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return { ok: true, message: 'Save dialog started. Check your Downloads folder.' };
  } catch {
    return { ok: false, message: 'The browser blocked saving this file. Open the app on Android to export it.' };
  }
}
