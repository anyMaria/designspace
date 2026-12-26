import { beforeEach, expect, it, vi } from 'vitest';
import type { JDownloaderBackend, Platform } from '@/platform/types';
import { useLibraryStore } from '@/state/libraryStore';
import { useUiStore } from '@/state/uiStore';
import type { Item } from '@/state/types';
import { tryWhatWaited } from './getFiles';

const refresh = vi.fn();
const statuses = vi.fn(() => Promise.reject(new Error('stop here')));
const platform = {
  kind: 'tauri',
  net: {
    jd: { refresh, statuses, forget: () => Promise.resolve() } as unknown as JDownloaderBackend,
  },
  db: { execute: () => Promise.resolve() },
} as unknown as Platform;

function link(code: string, note?: string): void {
  const item = {
    id: 'a',
    kind: 'link',
    url: 'https://www.youtube.com/watch?v=a',
    linkMeta: { files: 'failed', filesProblem: { code, note } },
    deletedAt: null,
  } as Item;
  useLibraryStore.setState({ items: new Map([['a', item]]) });
}

beforeEach(() => {
  vi.clearAllMocks();
  useUiStore.setState({ jdownloader: true });
});

it('tries again once JDownloader is there', async () => {
  link('jd_offline');
  refresh.mockResolvedValue({ device: null });
  await tryWhatWaited(platform);
  expect(statuses).not.toHaveBeenCalled();
  refresh.mockResolvedValue({ device: { id: 'pc' } });
  await tryWhatWaited(platform);
  expect(statuses).toHaveBeenCalledWith(['a']);
});

it('does not ask when nothing waited for JDownloader', async () => {
  link('offline');
  await tryWhatWaited(platform);
  expect(refresh).not.toHaveBeenCalled();
});

it('tries links again that the app itself blocked, but only until there is a reason', async () => {
  refresh.mockResolvedValue({ device: { id: 'pc' } });
  link('unknown');
  await tryWhatWaited(platform);
  expect(statuses).toHaveBeenCalledTimes(1);
  expect(useLibraryStore.getState().items.get('a')?.linkMeta?.filesProblem).toEqual({
    code: 'unknown',
    note: 'stop here',
  });
  await tryWhatWaited(platform);
  expect(statuses).toHaveBeenCalledTimes(1);
});
