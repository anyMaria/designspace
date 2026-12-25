/// <reference lib="webworker" />
import type { FileSource } from '@/platform/types';
import { makeLight, type LightRequest, type LightResult } from '@/sync/light';

declare const self: DedicatedWorkerGlobalScope;

/** Makes lighter copies away from the main thread. The file's bytes come from the page, a piece at
 * a time, because only the page can reach the library folder. */
export type LightWorkerIn =
  | { t: 'make'; size: number; type: string; request: LightRequest }
  | { t: 'bytes'; id: number; bytes: ArrayBuffer }
  | { t: 'failed'; id: number; error: string };
export type LightWorkerOut =
  { t: 'read'; id: number; start: number; end: number } | { t: 'done'; result: LightResult };

const waiting = new Map<
  number,
  { resolve: (b: Uint8Array<ArrayBuffer>) => void; reject: (e: Error) => void }
>();
let nextId = 0;

function post(message: LightWorkerOut, transfer: Transferable[] = []): void {
  self.postMessage(message, transfer);
}

self.onmessage = (event: MessageEvent<LightWorkerIn>) => {
  const message = event.data;
  if (message.t !== 'make') {
    const read = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.t === 'bytes') read?.resolve(new Uint8Array(message.bytes));
    else read?.reject(new Error(message.error));
    return;
  }
  const file: FileSource = {
    size: message.size,
    type: message.type,
    slice: (start, end) =>
      new Promise((resolve, reject) => {
        const id = ++nextId;
        waiting.set(id, { resolve, reject });
        post({ t: 'read', id, start, end });
      }),
  };
  void makeLight(file, message.request).then((result) =>
    post({ t: 'done', result }, result.kind === 'made' ? [result.bytes.buffer] : []),
  );
};
