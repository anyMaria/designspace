import { extensionOf } from '@/lib/fileKinds';

/** The "path" of a file that is not in this device's library folder: `cloud/<hash>.<ext>`. On a
 * phone every file has one (the web app serves it from the device or from Cloudflare); on the PC it
 * only marks a font whose file is still on its way. */
const PREFIX = 'cloud/';

export function remoteFilePath(hash: string, fileName: string): string {
  const ext = extensionOf(fileName).replace(/[^a-z0-9]/g, '');
  return `${PREFIX}${hash}${ext ? `.${ext}` : ''}`;
}

export function isRemotePath(path: string | null | undefined): boolean {
  return !!path?.startsWith(PREFIX);
}

export function hashFromPath(path: string): string | null {
  return /^cloud\/([0-9a-f]{64})(?:\.|$)/.exec(path)?.[1] ?? null;
}

/** A link's picture, on a phone: the link's own preview. */
export function remoteCoverPath(itemId: string): string {
  return `${PREFIX}cover-${itemId}`;
}

export function itemIdFromCoverPath(path: string): string | null {
  return /^cloud\/cover-([0-9A-Z]{26})$/.exec(path)?.[1] ?? null;
}
