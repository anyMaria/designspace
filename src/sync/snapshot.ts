import type { Platform } from '@/platform/types';
import { exportAll, type Op } from './ops';

type Db = Platform['db'];
type Bytes = Uint8Array<ArrayBuffer>;

/** The whole library's data as one file: gzipped, a batch of changes per line. */
export async function packSnapshot(db: Db): Promise<Bytes> {
  const encoder = new TextEncoder();
  const gzip = new CompressionStream('gzip');
  const packed = new Response(gzip.readable).arrayBuffer();
  const writer = gzip.writable.getWriter();
  for await (const ops of exportAll(db))
    if (ops.length > 0) await writer.write(encoder.encode(`${JSON.stringify(ops)}\n`));
  await writer.close();
  return new Uint8Array(await packed);
}

export async function* unpackSnapshot(bytes: Bytes): AsyncGenerator<{ ops: Op[]; done: number }> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const text = await new Response(stream).text();
  let at = 0;
  while (at < text.length) {
    const end = text.indexOf('\n', at);
    const line = text.slice(at, end === -1 ? undefined : end);
    at = end === -1 ? text.length : end + 1;
    if (line) yield { ops: JSON.parse(line) as Op[], done: at / text.length };
  }
}
