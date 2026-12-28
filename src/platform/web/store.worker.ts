/// <reference lib="webworker" />
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { ORIGINALS } from './paths';

declare const self: DedicatedWorkerGlobalScope;

/** Copies an added file into the browser's private file system a piece at a time, working out its
 * SHA-256 on the way: a long video never has to fit in memory. */
export interface StoreRequest {
  file: Blob;
}
export type StoreAnswer = { ok: true; hash: string; size: number } | { ok: false; error: string };

const PIECE = 4 * 1024 * 1024;

type Movable = FileSystemFileHandle & {
  move?: (directory: FileSystemDirectoryHandle, name: string) => Promise<void>;
};

async function write(
  folder: FileSystemDirectoryHandle,
  name: string,
  file: Blob,
  onPiece: (bytes: Uint8Array) => void,
): Promise<Movable> {
  const handle = (await folder.getFileHandle(name, { create: true })) as Movable;
  const access = await handle.createSyncAccessHandle();
  try {
    access.truncate(0);
    for (let at = 0; at < file.size; at += PIECE) {
      const bytes = new Uint8Array(await file.slice(at, at + PIECE).arrayBuffer());
      if (access.write(bytes, { at }) !== bytes.byteLength) throw new Error('no room left');
      onPiece(bytes);
    }
    access.flush();
  } finally {
    access.close();
  }
  return handle;
}

async function store(file: Blob): Promise<StoreAnswer> {
  const root = await navigator.storage.getDirectory();
  const folder = await root.getDirectoryHandle(ORIGINALS, { create: true });
  const temporary = `${crypto.randomUUID()}.part`;
  const hasher = sha256.create();
  try {
    const handle = await write(folder, temporary, file, (bytes) => hasher.update(bytes));
    const hash = bytesToHex(hasher.digest());
    // Under its real name only once it is complete.
    if (handle.move) await handle.move(folder, hash);
    else {
      await write(folder, hash, file, () => undefined);
      await folder.removeEntry(temporary);
    }
    return { ok: true, hash, size: file.size };
  } catch (err) {
    await folder.removeEntry(temporary).catch(() => undefined);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

self.onmessage = (event: MessageEvent<StoreRequest>) => {
  void store(event.data.file).then((answer) => self.postMessage(answer));
};
