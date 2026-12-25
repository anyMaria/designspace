import type { DbStatement, Platform } from '@/platform/types';
import { noteGeometry } from '@/design/tokens';
import { enrichNewLink } from '@/features/import/importLink';
import {
  importFiles,
  planBatchPlacements,
  type PlacementTarget,
} from '@/features/import/importItems';
import { newId } from '@/lib/ids';
import { emptyNoteBody } from '@/lib/noteText';
import { detectMediaKind } from '@/lib/fileKinds';
import { refreshStores } from './refresh';
import { isHeic } from './files';

/** Turning what arrives by itself (the Apple Shortcut) into items on the Library map. */

const ORIGIN = { x: 0, y: 0 };

async function spot(platform: Platform): Promise<PlacementTarget> {
  const plan = await planBatchPlacements(platform, ORIGIN, 1, { background: true });
  return {
    boardId: plan.primaryBoardId,
    boardOnly: plan.boardOnly,
    rect: plan.primaryRects[0],
    z: plan.primaryZStart,
  };
}

function placementStatement(id: string, at: PlacementTarget, now: string): DbStatement {
  return {
    sql: `INSERT INTO placements (board_id, item_id, x, y, w, h, z, added_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [at.boardId, id, at.rect.x, at.rect.y, at.rect.w, at.rect.h, at.z, now],
  };
}

export function firstUrl(text: string): string | null {
  const found = /https?:\/\/[^\s<>"']+/i.exec(text)?.[0].replace(/[.,;:!?)\]]+$/, '');
  if (!found) return null;
  try {
    return new URL(found).toString();
  } catch {
    return null;
  }
}

/** A link if there is one in it, otherwise a note. */
export async function addText(platform: Platform, text: string): Promise<string> {
  const at = await spot(platform);
  const id = newId();
  const now = new Date().toISOString();
  const url = firstUrl(text);
  if (url) {
    await platform.db.batch([
      {
        sql: `INSERT INTO items (id, kind, title, url, status, derived_v, created_at, updated_at)
              VALUES (?, 'link', ?, ?, 'pending', 0, ?, ?)`,
        params: [id, new URL(url).hostname, url, now, now],
      },
      placementStatement(id, at, now),
    ]);
  } else {
    const clean = text.trim();
    const body = clean
      ? {
          type: 'doc',
          content: clean.split(/\n+/).map((line) => ({
            type: 'paragraph',
            content: [{ type: 'text', text: line }],
          })),
        }
      : emptyNoteBody();
    const rect = { ...at.rect, w: noteGeometry.defaultW, h: noteGeometry.defaultH };
    await platform.db.batch([
      {
        sql: `INSERT INTO items (id, kind, title, status, derived_v, created_at, updated_at,
                sorted_at, body, body_text, color)
              VALUES (?, 'note', '', 'ok', 0, ?, ?, ?, ?, ?, 'cream')`,
        params: [id, now, now, now, JSON.stringify(body), clean],
      },
      placementStatement(id, { ...at, rect }, now),
    ]);
  }
  await refreshStores(
    platform,
    new Map([
      ['items', new Set([id])],
      ['placements', new Set([`${at.boardId}|${id}`])],
    ]),
  );
  // Only the PC may go and look at the page; from a phone it travels as "pending".
  if (url && platform.net.enabled()) void enrichNewLink(platform, id, url);
  return id;
}

/** iPhone photos in Apple's own format, which Windows can't show: a full-size JPEG instead, as the
 * phone itself does when you pick a photo. */
export async function heicToJpeg(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.94 });
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } finally {
    bitmap.close();
  }
}

const EXTENSION: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'video/mp4': 'mp4',
  'video/x-m4v': 'm4v',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'application/pdf': 'pdf',
  'font/ttf': 'ttf',
  'font/otf': 'otf',
  'font/woff': 'woff',
  'font/woff2': 'woff2',
};

export async function addSentFile(
  platform: Platform,
  bytes: Uint8Array<ArrayBuffer>,
  name: string | null,
  type: string | null,
): Promise<void> {
  const known = EXTENSION[type ?? ''];
  let fileName = name?.trim() || `Sent ${new Date().toISOString().slice(0, 10)}`;
  if (known && detectMediaKind(fileName) === null && !isHeic(fileName, null))
    fileName = `${fileName}.${known}`;
  let file = new File([bytes], fileName, { type: type ?? '' });
  if (isHeic(fileName, type)) file = await heicToJpeg(file);
  await importFiles(platform, [file], ORIGIN, undefined, { background: true });
}
