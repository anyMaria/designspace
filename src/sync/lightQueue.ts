import type { FileSource } from '@/platform/types';
import type { LightWorkerIn, LightWorkerOut } from '@/workers/light.worker';
import { makeLight, type LightRequest, type LightResult } from './light';

/** `makeLight` in a worker of its own, which goes away afterwards with everything it held. */
function inWorker(file: FileSource, request: LightRequest): Promise<LightResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/light.worker.ts', import.meta.url), {
      type: 'module',
    });
    const send = (message: LightWorkerIn, transfer: Transferable[] = []): void =>
      worker.postMessage(message, transfer);
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || 'the worker stopped'));
    };
    worker.onmessage = (event: MessageEvent<LightWorkerOut>) => {
      const message = event.data;
      if (message.t === 'done') {
        worker.terminate();
        resolve(message.result);
        return;
      }
      file.slice(message.start, message.end).then(
        (bytes) => send({ t: 'bytes', id: message.id, bytes: bytes.buffer }, [bytes.buffer]),
        (err: unknown) => send({ t: 'failed', id: message.id, error: String(err) }),
      );
    };
    send({ t: 'make', size: file.size, type: file.type, request });
  });
}

/** Makes the lighter copy of a file. A video is tried again on the page itself: some browsers only
 * let the page convert. */
export async function makeLightCopy(
  file: FileSource,
  request: LightRequest,
): Promise<LightResult> {
  let result: LightResult;
  try {
    result = await inWorker(file, request);
  } catch {
    return makeLight(file, request);
  }
  if (result.kind === 'none' && request.kind === 'video') return makeLight(file, request);
  return result;
}
