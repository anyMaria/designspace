import { useEffect, useRef, useState } from 'react';
import { ClipboardPaste, FolderOpen, Newspaper } from 'lucide-react';
import type { DbRow, Platform } from '@/platform/types';
import type { Item } from '@/state/types';
import { Button, Dialog, Slider, Thumb } from '@/design/components';
import { askForPicture, copiedPicture } from '@/features/import/linkPicture';
import { drawMoments, lookOfPicture, lookOfPlayer } from '@/lib/videoFrame';
import { formatDuration } from '@/lib/formatDuration';
import { logger } from '@/lib/logger';
import { useLibraryStore } from '@/state/libraryStore';
import { useThumbnailStore } from '@/state/thumbnailStore';
import { en } from '@/i18n/en';
import { setThumbnail, type NewLook } from './setThumbnail';
import './thumbnail.css';

const t = en.thumbnail;
const MOMENTS = 8;

interface Moment {
  seconds: number;
  picture: string;
}

function Chooser({
  platform,
  item,
  onClose,
}: {
  platform: Platform;
  item: Item;
  onClose: () => void;
}) {
  const player = useRef<HTMLVideoElement>(null);
  const [length, setLength] = useState(0);
  const [at, setAt] = useState((item.posterMs ?? 0) / 1000);
  const [moments, setMoments] = useState<Moment[]>([]);
  const [broken, setBroken] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The picture of the post that the video came from: its link is in the Trash. */
  const [ofPost, setOfPost] = useState<string | null>(null);
  const src = platform.media.originalUrl(item.filePath ?? '');

  useEffect(() => {
    if (!item.sourceUrl) return;
    let cancelled = false;
    void platform.db
      .select<DbRow>(
        `SELECT cover_path FROM items WHERE kind = 'link' AND url = ? AND cover_path IS NOT NULL`,
        [item.sourceUrl],
      )
      .then(([link]) => !cancelled && link && setOfPost(String(link.cover_path)));
    return () => {
      cancelled = true;
    };
  }, [platform, item.sourceUrl]);

  // A second player goes through the video for the small pictures.
  useEffect(() => {
    if (length === 0) return;
    const stop = new AbortController();
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onloadedmetadata = () => {
      drawMoments(
        video,
        MOMENTS,
        (seconds, picture) => setMoments((old) => [...old, { seconds, picture }]),
        stop.signal,
      ).catch((err: unknown) => logger.warn('Reading moments of a video failed', err));
    };
    video.src = src;
    return () => {
      stop.abort();
      video.removeAttribute('src');
      video.load();
    };
  }, [src, length]);

  function go(seconds: number): void {
    setAt(seconds);
    if (player.current) player.current.currentTime = seconds;
  }

  async function put(work: () => Promise<NewLook | null>): Promise<void> {
    setBusy(true);
    if (await setThumbnail(platform, item.id, work())) onClose();
    else setBusy(false);
  }

  const pickMoment = () => put(async () => (player.current ? lookOfPlayer(player.current) : null));

  const pickPicture = (get: () => Promise<Blob | null>) =>
    put(async () => {
      const picture = await get();
      if (!picture) return null;
      const look = await lookOfPicture(picture, (item.width ?? 1) / (item.height ?? 1));
      // On the PC it stays in the library folder, so the thumbnail can be made again.
      const kept =
        platform.kind === 'web'
          ? null
          : await platform.media.importBytes(
              `thumbnail-${Date.now()}.${picture.type.split('/')[1] || 'png'}`,
              new Uint8Array(await picture.arrayBuffer()),
            );
      return { ...look, coverPath: kept?.relPath };
    });

  const pickOfPost = (coverPath: string) =>
    put(async () => {
      const res = await fetch(platform.media.originalUrl(coverPath));
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${coverPath}`);
      const look = await lookOfPicture(await res.blob(), (item.width ?? 1) / (item.height ?? 1));
      return { ...look, coverPath };
    });
  return (
    <div className="ds-thumbnail">
      {broken ? (
        <>
          <div className="ds-thumbnail__now">
            <Thumb platform={platform} item={item} size={512} fit="contain" />
          </div>
          <p>{t.cantPlay}</p>
        </>
      ) : (
        <>
          <video
            ref={player}
            className="ds-thumbnail__player"
            src={src}
            crossOrigin="anonymous"
            muted
            playsInline
            preload="auto"
            aria-label={t.preview}
            onLoadedMetadata={(e) => {
              setLength(e.currentTarget.duration);
              e.currentTarget.currentTime = Math.max(0, at);
            }}
            onError={() => setBroken(true)}
          />
          <div className="ds-thumbnail__moments">
            {moments.map(({ seconds, picture }) => (
              <button
                key={seconds}
                type="button"
                aria-label={t.moment(formatDuration(seconds * 1000))}
                aria-pressed={Math.abs(seconds - at) < 0.05}
                onClick={() => go(seconds)}
              >
                <img src={picture} alt="" />
              </button>
            ))}
          </div>
          <Slider
            aria-label={t.slider}
            min={0}
            max={length || 1}
            step="any"
            value={Math.max(0, at)}
            onChange={(e) => go(Number(e.target.value))}
          />
        </>
      )}
      <div className="ds-thumbnail__actions">
        {!broken && (
          <Button
            variant="primary"
            disabled={busy || length === 0}
            onClick={() => void pickMoment()}
          >
            {t.useMoment}
          </Button>
        )}
        {ofPost && (
          <Button
            icon={<Newspaper size={16} />}
            disabled={busy}
            onClick={() => void pickOfPost(ofPost)}
          >
            {t.ofPost}
          </Button>
        )}
        <Button
          icon={<FolderOpen size={16} />}
          disabled={busy}
          onClick={() => void pickPicture(() => askForPicture(platform))}
        >
          {en.link.choosePicture}
        </Button>
        <Button
          icon={<ClipboardPaste size={16} />}
          disabled={busy}
          onClick={() => void pickPicture(() => copiedPicture(platform))}
        >
          {en.link.pastePicture}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          {t.cancel}
        </Button>
      </div>
    </div>
  );
}

/** Choosing the thumbnail of a video: a moment of it, or a picture. Shown once by the shell. */
export function ThumbnailDialog({ platform }: { platform: Platform }) {
  const { itemId, close } = useThumbnailStore();
  const item = useLibraryStore((s) => (itemId ? s.items.get(itemId) : undefined));
  if (!item || item.deletedAt) return null;
  return (
    <Dialog title={t.title} onClose={close}>
      <Chooser key={item.id} platform={platform} item={item} onClose={close} />
    </Dialog>
  );
}
