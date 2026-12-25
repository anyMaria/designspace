import type { Platform } from '@/platform/types';
import { en } from '@/i18n/en';
import { setSharedWithClaude } from '@/state/loadSettings';
import { useSettingsStore } from '@/state/settingsStore';
import { useToastStore } from '@/state/toastStore';
import { useSyncStore } from '@/sync/syncStore';

/** The switches for Claude only show once it is connected, or while something is shared. */
export function useClaudeSwitch(id: string): { show: boolean; on: boolean } {
  const on = useSettingsStore((s) => s.sharedWithClaude.includes(id));
  const connected = useSyncStore((s) => s.claude === true);
  return { show: connected || on, on };
}

export async function shareWithClaude(
  platform: Platform,
  place: { id: string; name: string },
  on: boolean,
): Promise<void> {
  await setSharedWithClaude(platform, place.id, on);
  useToastStore
    .getState()
    .show(on ? en.claude.sharedNow(place.name) : en.claude.notShared(place.name));
}
