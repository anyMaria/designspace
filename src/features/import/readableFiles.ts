import { logger } from '@/lib/logger';
import { isHeic } from '@/sync/files';
import { heicToJpeg } from '@/sync/inbox';

/** Windows can't show Apple's own picture format. */
export async function readableFiles(files: File[]): Promise<File[]> {
  const out: File[] = [];
  for (const file of files) {
    try {
      out.push(isHeic(file.name, file.type) ? await heicToJpeg(file) : file);
    } catch (err) {
      logger.warn(`Converting ${file.name} failed`, err);
      out.push(file);
    }
  }
  return out;
}
