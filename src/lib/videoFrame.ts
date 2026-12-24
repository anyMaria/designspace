import { encodeCanvas } from './encodeImage';
import { fitLongSide } from './geometry';
import { extractPalette, weightedColorFamilies, type PaletteEntry } from './color';

/** Cover-frame + palette extraction for video items (§2.4, §4.9). Unlike image ingest
 * (`ingest.worker.ts`), this runs on the *main thread*, not a Worker — decoding a specific video
 * frame needs a real `<video>` element (`createImageBitmap` can't seek a video by timestamp, and
 * Workers have no DOM), so there's no way to move this off-thread without WebCodecs + a demuxer,
 * which is a lot of machinery for one frame per import. Imports already run one file at a time
 * with a progress card, so a short main-thread stall per video is an acceptable trade — see
 * docs/DECISIONS.md. */

const T128 = 128;
const T512 = 512;
const PALETTE_SAMPLE = 64;
const WEBP_QUALITY = 0.82;
/** Where the automatic cover frame lands: 10% into the clip (never frame 0, which is often a
 * black flash or slate) — "Set cover frame" (M5-2's scrubber, still a follow-up) lets the owner
 * override it per item. */
const AUTO_POSTER_FRACTION = 0.1;

export interface VideoDerivatives {
  width: number;
  height: number;
  durationMs: number;
  posterMs: number;
  t128: ArrayBuffer;
  t512: ArrayBuffer;
  palette: PaletteEntry[];
  colorFamilies: string[];
}

function loadedMetadata(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error('unsupported video codec or container'));
  });
}

function seeked(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve, reject) => {
    video.onseeked = () => resolve();
    video.onerror = () => reject(new Error('seek failed'));
  });
}

/** One frame of a video, from wherever it could be read. */
interface Frame {
  source: CanvasImageSource;
  width: number;
  height: number;
}

function drawFrame(frame: Frame, longSide: number): HTMLCanvasElement {
  const { w, h } = fitLongSide(frame.width, frame.height, longSide);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(frame.source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** A square, aspect-squashed downsample for uniform color sampling — matches
 * `ingest.worker.ts`'s `sampleRgba` for images exactly, so palette extraction behaves the same
 * regardless of kind. */
function drawSquareSample(frame: Frame, size: number): Uint8ClampedArray {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(frame.source, 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size).data;
}

async function canvasToWebp(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  return (await encodeCanvas(canvas, WEBP_QUALITY)).arrayBuffer();
}

async function describeFrame(
  frame: Frame,
  durationMs: number,
  posterMs: number,
): Promise<VideoDerivatives> {
  const [t128, t512] = await Promise.all([
    canvasToWebp(drawFrame(frame, T128)),
    canvasToWebp(drawFrame(frame, T512)),
  ]);
  const palette = extractPalette(drawSquareSample(frame, PALETTE_SAMPLE), 5);
  return {
    width: frame.width,
    height: frame.height,
    durationMs,
    posterMs,
    t128,
    t512,
    palette,
    colorFamilies: weightedColorFamilies(palette),
  };
}

function posterTime(durationMs: number, override: number | undefined): number {
  const wanted = override ?? Math.round(durationMs * AUTO_POSTER_FRACTION);
  return Math.max(1, Math.min(wanted, durationMs));
}

/** Extracts duration, a cover-frame thumbnail (two sizes, matching the image pipeline's t128/
 * t512), and a palette from that frame — so a video is just as searchable/connectable by color
 * as an image, computed once rather than needing its own separate path everywhere else. Rejects
 * for any codec/container `<video>` can't decode, which callers should map to `status:
 * 'unsupported'` (§2.4's fallback tile) rather than retrying. */
export async function extractVideoDerivatives(
  file: Blob | ArrayBuffer,
  mime: string,
  posterMsOverride?: number,
): Promise<VideoDerivatives> {
  // Wrapping a file that is on disk doesn't read it.
  const blob = new Blob([file], { type: mime });
  try {
    return await fromVideoElement(blob, posterMsOverride);
  } catch (err) {
    // A phone may refuse to load a video nobody tapped on, or be slow to: read the frame directly.
    try {
      return await fromDecoder(blob, posterMsOverride);
    } catch {
      throw err;
    }
  }
}

async function fromDecoder(
  blob: Blob,
  posterMsOverride: number | undefined,
): Promise<VideoDerivatives> {
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error('unsupported video codec');
    const durationMs = Math.round((await input.computeDuration()) * 1000);
    const posterMs = posterTime(durationMs, posterMsOverride);
    const wrapped = await new CanvasSink(track).getCanvas(posterMs / 1000);
    if (!wrapped) throw new Error('no frame to show');
    const { canvas } = wrapped;
    return await describeFrame(
      { source: canvas, width: canvas.width, height: canvas.height },
      durationMs,
      posterMs,
    );
  } finally {
    input.dispose();
  }
}

const VIDEO_TIMEOUT_MS = 15_000;

function inTime<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the video did not load')), VIDEO_TIMEOUT_MS);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function fromVideoElement(
  blob: Blob,
  posterMsOverride: number | undefined,
): Promise<VideoDerivatives> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    await inTime(loadedMetadata(video));
    const durationMs = Math.round(video.duration * 1000);
    const posterMs = posterTime(durationMs, posterMsOverride);

    const seekDone = seeked(video);
    video.currentTime = posterMs / 1000;
    await inTime(seekDone);
    return await describeFrame(
      { source: video, width: video.videoWidth, height: video.videoHeight },
      durationMs,
      posterMs,
    );
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute('src');
    video.load();
  }
}
