import { useRef, useState } from 'react';
import { Camera, FileUp, Images, Link2, StickyNote } from 'lucide-react';
import type { Platform } from '@/platform';
import { useHistoryStore } from '@/commands/history';
import { createCreateNoteCommand } from '@/commands/noteCommands';
import { noteGeometry } from '@/design/tokens';
import { freeCentreFor } from '@/features/import/importItems';
import { importLink } from '@/features/import/importLink';
import { importFilesWithPdfChoice } from '@/features/import/importWithPdfChoice';
import { en } from '@/i18n/en';
import { useBoardStore } from '@/state/boardStore';
import { firstUrl, heicToJpeg } from '@/sync/inbox';
import { isHeic } from '@/sync/files';
import { logger } from '@/lib/logger';
import { NameSheet } from './NameSheet';
import { Sheet } from './Sheet';

const t = en.mobile;
const FILES = '.pdf,.ttf,.otf,.woff,.woff2,image/*,video/*,application/pdf,font/*';

/** Windows can't show Apple's own picture format. */
async function readable(files: File[]): Promise<File[]> {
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

/** Everything lands on the space that is open (`middle` is the middle of the screen there), and on the
 * Library map. */
export function AddSheet({
  platform,
  middle,
  onNote,
  onClose,
}: {
  platform: Platform;
  middle: () => { x: number; y: number };
  onNote: (id: string) => void;
  onClose: () => void;
}) {
  const [link, setLink] = useState(false);
  const makingNote = useRef(false);
  const photos = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);

  async function add(list: FileList | null): Promise<void> {
    const chosen = Array.from(list ?? []);
    if (chosen.length === 0) return;
    onClose();
    await importFilesWithPdfChoice(platform, await readable(chosen), middle());
  }

  async function addNote(): Promise<void> {
    const { currentBoardId, boards } = useBoardStore.getState();
    if (!currentBoardId || makingNote.current) return;
    makingNote.current = true; // a quick second tap must not make a second note
    const spot = freeCentreFor(middle(), { w: noteGeometry.defaultW, h: noteGeometry.defaultH });
    const { command, item } = createCreateNoteCommand(
      platform,
      currentBoardId,
      boards.get(currentBoardId)?.kind !== 'board',
      spot.x,
      spot.y,
      '',
      'cream',
    );
    await useHistoryStore.getState().execute(command);
    onNote(item.id);
  }

  function addLink(text: string): void {
    onClose();
    void importLink(platform, firstUrl(text) ?? `https://${text}`, middle(), true);
  }

  if (link)
    return (
      <NameSheet
        title={t.addLink}
        label={t.linkPlaceholder}
        onSave={addLink}
        onClose={onClose}
        input={{ type: 'text', inputMode: 'url', autoCapitalize: 'none', autoCorrect: 'off' }}
      />
    );

  const input = (ref: typeof photos, accept: string, capture = false) => (
    <input
      ref={ref}
      type="file"
      hidden
      multiple={!capture}
      accept={accept}
      capture={capture ? 'environment' : undefined}
      onChange={(e) => void add(e.target.files)}
    />
  );
  return (
    <Sheet title={t.add} onClose={onClose}>
      <div className="ds-m-add">
        <button type="button" onClick={() => photos.current?.click()}>
          <Images aria-hidden />
          {t.addPhotos}
        </button>
        <button type="button" onClick={() => camera.current?.click()}>
          <Camera aria-hidden />
          {t.addCamera}
        </button>
        <button type="button" onClick={() => files.current?.click()}>
          <FileUp aria-hidden />
          {t.addFiles}
        </button>
        <button type="button" onClick={() => setLink(true)}>
          <Link2 aria-hidden />
          {t.addLink}
        </button>
        <button type="button" onClick={() => void addNote()}>
          <StickyNote aria-hidden />
          {t.addNote}
        </button>
      </div>
      {input(photos, 'image/*,video/*')}
      {input(files, FILES)}
      {input(camera, 'image/*,video/*', true)}
    </Sheet>
  );
}
