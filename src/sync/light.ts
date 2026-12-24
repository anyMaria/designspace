import type { FileSource } from '@/platform/types';
import { extensionOf } from '@/lib/fileKinds';
import { encodeCanvas } from '@/lib/encodeImage';
import { fitLongSide } from '@/lib/geometry';

/** The lighter copy that stays on Cloudflare so phones and tablets can always show an item, also
 * when the PC is off: pictures up to 2048 px, videos in 720p. Files that are light already, and
 * the ones that only work whole (fonts, PDFs), are kept as they are. */

export type LightKind = 'image' | 'video' | 'pdf' | 'font';
export type LightResult =
  /** The original itself is light enough. */
  | { kind: 'original' }
  | { kind: 'made'; bytes: Uint8Array<ArrayBuffer>; type: string }
  /** This device can't make one. */
  | { kind: 'none'; reason: string };

export interface LightRequest {
  kind: LightKind;
  fileName: string;
  width: number | null;
  height: number | null;
}

const MB = 1024 * 1024;
const IMAGE_SIDE = 2048;
const IMAGE_QUALITY = 0.84;
const SMALL_IMAGE = 600 * 1024;
/** Not worth making again if it is within the size and about this light. */
const LIGHT_IMAGE = 1.5 * MB;
const WHOLE_FILE_MAX = 50 * MB;

const VIDEO_SHORT_SIDE = 720;
const VIDEO_BITRATE = 2_000_000;
const AUDIO_BITRATE = 128_000;
const LIGHT_VIDEO_BITRATE = 3_500_000;
const MAX_FPS = 31;

const wholeIfSmall = (size: number): LightResult =>
  size <= WHOLE_FILE_MAX ? { kind: 'original' } : { kind: 'none', reason: 'too_large' };

export async function makeLight(file: FileSource, request: LightRequest): Promise<LightResult> {
  if (request.kind === 'pdf' || request.kind === 'font') return wholeIfSmall(file.size);
  try {
    return request.kind === 'image'
      ? await lightImage(file, request)
      : await lightVideo(file, request);
  } catch (err) {
    return { kind: 'none', reason: err instanceof Error ? err.message : String(err) };
  }
}

async function lightImage(file: FileSource, request: LightRequest): Promise<LightResult> {
  const ext = extensionOf(request.fileName);
  if (ext === 'svg' || ext === 'gif') return wholeIfSmall(file.size); // vectors, animations
  if (file.size <= SMALL_IMAGE) return { kind: 'original' };
  const blob = new Blob([await file.slice(0, file.size)], { type: file.type });
  const bitmap = await createImageBitmap(blob);
  try {
    const { w, h } = fitLongSide(bitmap.width, bitmap.height, IMAGE_SIDE);
    if (w >= bitmap.width && file.size <= LIGHT_IMAGE) return { kind: 'original' };
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(Math.min(w, bitmap.width))),
      Math.max(1, Math.round(Math.min(h, bitmap.height))),
    );
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2D canvas');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const made = await encodeCanvas(canvas, IMAGE_QUALITY);
    if (made.size >= file.size) return { kind: 'original' };
    return { kind: 'made', bytes: new Uint8Array(await made.arrayBuffer()), type: made.type };
  } finally {
    bitmap.close();
  }
}

const PLAYS_EVERYWHERE = new Set(['mp4', 'm4v', 'mov']);

async function lightVideo(file: FileSource, request: LightRequest): Promise<LightResult> {
  const M = await import('mediabunny');
  const input = new M.Input({
    source: new M.CustomSource({
      getSize: () => file.size,
      read: (start, end) => file.slice(start, end),
      maxCacheSize: 32 * MB,
      prefetchProfile: 'network',
    }),
    formats: M.ALL_FORMATS,
  });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return { kind: 'none', reason: 'no video track' };
    const audio = await input.getPrimaryAudioTrack();
    const audioCodec = audio ? await audio.getCodec() : null;
    const width = await track.getDisplayWidth();
    const height = await track.getDisplayHeight();
    const seconds = await input.computeDuration();
    const scale = Math.min(1, VIDEO_SHORT_SIDE / Math.min(width, height));

    const alreadyLight =
      PLAYS_EVERYWHERE.has(extensionOf(request.fileName)) &&
      (await track.getCodec()) === 'avc' &&
      (audioCodec === null || audioCodec === 'aac') &&
      scale === 1 &&
      (file.size * 8) / Math.max(seconds, 1) <= LIGHT_VIDEO_BITRATE;
    if (alreadyLight) return { kind: 'original' };

    const fps = (await track.computePacketStats(120)).averagePacketRate;
    const even = (n: number): number => Math.max(2, Math.round((n * scale) / 2) * 2);
    const target = new M.BufferTarget();
    const conversion = await M.Conversion.init({
      input,
      output: new M.Output({
        format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }),
        target,
      }),
      video: {
        width: even(width),
        height: even(height),
        fit: 'fill',
        codec: 'avc',
        forceTranscode: true,
        quality: new M.Quality({ bitrate: VIDEO_BITRATE }),
        ...(fps > MAX_FPS ? { frameRate: 30 } : {}),
      },
      // AAC sound is copied as it is: making it again fails on some phones.
      audio:
        audioCodec === 'aac'
          ? { codec: 'aac' }
          : { codec: 'aac', quality: new M.Quality({ bitrate: AUDIO_BITRATE }) },
    });
    const keeps = (type: string): boolean =>
      conversion.utilizedTracks.some((t) => t.type === type);
    // A copy that lost its sound would look like a broken video.
    if (!conversion.isValid || !keeps('video') || (audio && !keeps('audio')))
      return {
        kind: 'none',
        reason: conversion.discardedTracks.map((t) => t.reason).join(', ') || 'cannot convert',
      };
    await conversion.execute();
    if (!target.buffer) return { kind: 'none', reason: 'nothing was written' };
    if (target.buffer.byteLength >= file.size && scale === 1 && request.fileName.endsWith('.mp4'))
      return { kind: 'original' };
    return { kind: 'made', bytes: new Uint8Array(target.buffer), type: 'video/mp4' };
  } finally {
    input.dispose();
  }
}
