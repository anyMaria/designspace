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
 * black flash or slate). The owner can choose
 * another thumbnail per item. */
const AUTO_POSTER_FRACTION = 0.1;

/** `posterMs` of a video whose thumbnail is a picture instead of one of its moments. */
export const POSTER_IS_PICTURE = -1;

/** The thumbnail of a video, and the colours it is found by. */
export interface VideoLook {
  posterMs: number;
  t128: ArrayBuffer;
  t512: ArrayBuffer;
  palette: PaletteEntry[];
  colorFamilies: string[];
}

export interface VideoDerivatives extends VideoLook {
  width: number;
  height: number;
  durationMs: number;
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

async function lookOf(frame: Frame, posterMs: number): Promise<VideoLook> {
  const [t128, t512] = await Promise.all([
    canvasToWebp(drawFrame(frame, T128)),
    canvasToWebp(drawFrame(frame, T512)),
  ]);
  const palette = extractPalette(drawSquareSample(frame, PALETTE_SAMPLE), 5);
  return { posterMs, t128, t512, palette, colorFamilies: weightedColorFamilies(palette) };
}

async function describeFrame(
  frame: Frame,
  durationMs: number,
  posterMs: number,
): Promise<VideoDerivatives> {
  const { width, height } = frame;
  return { width, height, durationMs, ...(await lookOf(frame, posterMs)) };
}

/** What a player shows right now, as its video's thumbnail. */
export function lookOfPlayer(video: HTMLVideoElement): Promise<VideoLook> {
  return lookOf(
    { source: video, width: video.videoWidth, height: video.videoHeight },
    Math.max(1, Math.round(video.currentTime * 1000)),
  );
}

/** How much of a picture may be cut off to give it the shape of the video. */
const CROP_UP_TO = 0.2;

/** A picture as the thumbnail of a video, in the shape of the video, because that is the shape of
 * its card. A very different shape is shown whole, on a blur of itself. */
export async function lookOfPicture(picture: Blob, aspect: number): Promise<VideoLook> {
  const image = await createImageBitmap(picture);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(aspect >= 1 ? T512 : T512 * aspect);
    canvas.height = Math.round(aspect >= 1 ? T512 / aspect : T512);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    const draw = (scale: number): void => {
      const [w, h] = [image.width * scale, image.height * scale];
      ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    };
    const [fitX, fitY] = [canvas.width / image.width, canvas.height / image.height];
    const [whole, filled] = [Math.min(fitX, fitY), Math.max(fitX, fitY)];
    draw(filled);
    if (1 - whole / filled > CROP_UP_TO) {
      const tiny = document.createElement('canvas');
      tiny.width = tiny.height = 8;
      tiny.getContext('2d')?.drawImage(canvas, 0, 0, 8, 8);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(tiny, 0, 0, canvas.width, canvas.height);
      draw(whole);
    }
    return await lookOf(
      { source: canvas, width: canvas.width, height: canvas.height },
      POSTER_IS_PICTURE,
    );
  } finally {
    image.close();
  }
}

/** Small pictures of moments spread over a video that has its metadata, one by one. */
export async function drawMoments(
  video: HTMLVideoElement,
  count: number,
  onMoment: (seconds: number, picture: string) => void,
  signal: AbortSignal,
): Promise<void> {
  for (let i = 0; i < count && !signal.aborted; i++) {
    const seconds = (video.duration * (i + 0.5)) / count;
    const done = seeked(video);
    video.currentTime = seconds;
    await inTime(done);
    const canvas = drawFrame(
      { source: video, width: video.videoWidth, height: video.videoHeight },
      T128 * 2,
    );
    if (!signal.aborted) onMoment(seconds, canvas.toDataURL('image/jpeg', 0.7));
  }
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
