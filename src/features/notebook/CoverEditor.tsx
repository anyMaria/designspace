import { useRef, useState } from 'react';
import { Image, ImageUp, Trash2, X } from 'lucide-react';
import type { Platform } from '@/platform/types';
import { useEscape } from '@/app/useEscape';
import { Button, IconButton } from '@/design/components';
import { noteColorNames } from '@/design/tokens';
import type { Notebook } from '@/state/types';
import { en } from '@/i18n/en';
import { addFilesToPage } from './addToPage';
import { coverCss } from './coverColor';
import { EmojiPicker } from './EmojiPicker';
import { LibraryPicker } from './LibraryPicker';
import { NotebookCover } from './NotebookCover';

const t = en.notebook;

/** The colour, the picture and the icon of a notebook. Every choice shows and is saved at once. */
export function CoverEditor({
  platform,
  notebook,
  onChange,
  onClose,
}: {
  platform: Platform;
  notebook: Notebook;
  onChange: (patch: Partial<Notebook>) => void;
  onClose: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEscape(!picking, onClose, { allowWhileTyping: true });
  const isOwn = notebook.color.startsWith('#');

  return (
    <div className="ds-cover-editor">
      <div className="ds-cover-editor__away" onClick={onClose} />
      <div className="ds-cover-editor__box" role="dialog" aria-label={t.coverOf(notebook.name)}>
        <div className="ds-cover-editor__head">
          <h2 className="font-display">{t.cover}</h2>
          <IconButton icon={<X size={20} />} label={en.series.close} onClick={onClose} />
        </div>
        <div className="ds-cover-editor__body">
          <NotebookCover platform={platform} notebook={notebook} large />
          <div className="ds-cover-editor__choices">
            <section aria-label={t.coverColor}>
              <h3>{t.coverColor}</h3>
              <div className="ds-notebook__colors">
                {noteColorNames.map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-label={en.notes.colorLabel(name)}
                    aria-pressed={name === notebook.color}
                    style={{ background: coverCss(name) }}
                    onClick={() => onChange({ color: name })}
                  />
                ))}
                <label className="ds-cover-editor__own" data-chosen={isOwn || undefined}>
                  <input
                    // Saved when the colour is chosen, not on the way there.
                    key={notebook.color}
                    ref={(el) => {
                      if (el) el.onchange = () => onChange({ color: el.value });
                    }}
                    type="color"
                    aria-label={t.ownColor}
                    defaultValue={coverCss(notebook.color)}
                  />
                </label>
              </div>
            </section>
            <section aria-label={t.coverPicture}>
              <h3>{t.coverPicture}</h3>
              <div className="ds-cover-editor__buttons">
                <Button icon={<Image size={16} />} onClick={() => setPicking(true)}>
                  {t.blocks.library}
                </Button>
                <Button icon={<ImageUp size={16} />} onClick={() => file.current?.click()}>
                  {t.fromDevice}
                </Button>
                {notebook.coverId && (
                  <Button
                    variant="ghost"
                    icon={<Trash2 size={16} />}
                    onClick={() => onChange({ coverId: null })}
                  >
                    {t.noPicture}
                  </Button>
                )}
              </div>
            </section>
            <section aria-label={t.icon}>
              <h3>{t.icon}</h3>
              <EmojiPicker value={notebook.icon} onChange={(icon) => onChange({ icon })} />
            </section>
          </div>
        </div>
      </div>
      <input
        ref={file}
        type="file"
        hidden
        accept="image/*"
        aria-label={t.coverPicture}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          void addFilesToPage(platform, files, notebook.id).then(([coverId]) => {
            if (coverId) onChange({ coverId });
          });
        }}
      />
      {picking && (
        <LibraryPicker
          platform={platform}
          pictureOnly
          onClose={() => setPicking(false)}
          onPick={([coverId]) => {
            setPicking(false);
            if (coverId) onChange({ coverId });
          }}
        />
      )}
    </div>
  );
}
