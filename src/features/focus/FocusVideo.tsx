import { useEffect, useRef, useState } from 'react';
import type { Platform } from '@/platform/types';
import { ExternalLink, Image as Picture } from 'lucide-react';
import { Button } from '@/design/components';
import { setThumbnail } from '@/features/details/setThumbnail';
import { sourceOf } from '@/lib/source';
import { en } from '@/i18n/en';
import type { Item } from '@/state/types';
import { lookOfPlayer } from '@/lib/videoFrame';
import { getSync } from '@/sync/appSync';

/** "Player with controls, loop, mute" (§2.4): the browser's own controls include mute, and `loop`
 * restarts at the end. Windows can't play every phone video (HEVC needs an extra codec): when the
 * library is synced, the lighter copy that the phone made plays instead. */
export function FocusVideo({ platform, item }: { platform: Platform; item: Item }) {
  const [failed, setFailed] = useState(item.status === 'unsupported' && platform.kind !== 'web');
  /** `null`: there is no lighter copy either. */
  const [light, setLight] = useState<string | null | undefined>(undefined);
  const player = useRef<HTMLVideoElement>(null);
  const source = sourceOf(item);
  const isPc = platform.sync?.role === 'pc';
  const canTryLight = isPc && !!item.fileHash;

  useEffect(() => {
    if (!failed || !canTryLight || !item.fileHash) return;
    let url: string | null = null;
    let cancelled = false;
    const load = async (hash: string): Promise<void> => {
      const connected = await platform.sync?.status();
      const copy = connected ? await getSync(platform)?.api.light(hash) : null;
      if (cancelled) return;
      if (copy) url = URL.createObjectURL(copy);
      setLight(url);
    };
    load(item.fileHash).catch(() => !cancelled && setLight(null));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [failed, canTryLight, platform, item.fileHash]);

  if (failed && !light) {
    const waiting = canTryLight && light === undefined;
    return (
      <div
        className="ds-focus__message"
        style={{ aspectRatio: '16 / 9' }}
        aria-busy={waiting}
        onClick={(e) => e.stopPropagation()}
      >
        {waiting ? null : missingText(platform)}
      </div>
    );
  }
  return (
    <>
      <video
        ref={player}
        className="ds-focus__media"
        crossOrigin="anonymous"
        src={light ?? platform.media.originalUrl(item.filePath ?? '')}
        poster={platform.cache.url(`t512/${item.id}`, item.thumbV)}
        controls
        loop
        autoPlay
        playsInline
        onError={() => (light ? setLight(null) : setFailed(true))}
        onClick={(e) => e.stopPropagation()}
      >
        {en.video.playerFallback}
      </video>
      {light && <div className="ds-focus__title">{en.video.lightCopy}</div>}
      <div className="ds-focus__actions" onClick={(e) => e.stopPropagation()}>
        {item.status === 'ok' && (
          <Button
            variant="ghost"
            icon={<Picture size={16} />}
            onClick={() =>
              player.current && void setThumbnail(platform, item.id, lookOfPlayer(player.current))
            }
          >
            {en.thumbnail.useNow}
          </Button>
        )}
        {source && (
          <Button
            variant="ghost"
            icon={<ExternalLink size={16} />}
            onClick={() => void platform.shell.openExternal(source.href)}
          >
            {en.source.open(source.hostname.replace(/^www\./, ''))}
          </Button>
        )}
      </div>
    </>
  );
}

function missingText(platform: Platform): string {
  if (platform.kind !== 'web') return en.video.unsupportedFallback;
  return navigator.onLine ? en.video.onlyOnPc : en.sync.original.notHere;
}
