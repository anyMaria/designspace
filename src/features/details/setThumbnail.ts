import type { Platform } from '@/platform/types';
import { useHistoryStore } from '@/commands/history';
import { createSetThumbnailCommand } from '@/commands/thumbnailCommands';
import type { VideoLook } from '@/lib/videoFrame';
import { logger } from '@/lib/logger';
import { useToastStore } from '@/state/toastStore';
import { en } from '@/i18n/en';

export type NewLook = VideoLook & { coverPath?: string | null };

/** Changes a video's thumbnail in one undo step. `false` when nothing was chosen or it failed. */
export async function setThumbnail(
  platform: Platform,
  itemId: string,
  look: Promise<NewLook | null>,
): Promise<boolean> {
  const { show } = useToastStore.getState();
  const { execute, undo } = useHistoryStore.getState();
  try {
    const made = await look;
    if (!made) return false;
    const thumbnail = { ...made, coverPath: made.coverPath ?? null };
    await execute(createSetThumbnailCommand(platform, itemId, thumbnail));
    show(en.thumbnail.changed, { actionLabel: en.thumbnail.undo, onAction: () => void undo() });
    return true;
  } catch (err) {
    logger.warn('Changing a thumbnail failed', err);
    show(en.thumbnail.failed);
    return false;
  }
}
