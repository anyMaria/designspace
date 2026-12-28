import { useState } from 'react';
import { Button } from '@/design/components';
import { en } from '@/i18n/en';
import { lastSign } from './lastSign';

const t = en.notebook;

/** To choose from; any other one can be typed. */
const EMOJI =
  '📓 📒 📔 📕 📗 📘 📙 📚 📝 ✏️ 🖊️ 🎨 🖌️ 🖍️ ✂️ 📐 📷 🎥 🎬 🎧 🎵 💡 ✨ ⭐ 🌈 🔥 ⚡ 🌸 🌿 🍓 🍋 🦄 🐚 🦋 🐈 🌙 ☀️ 🌊 🏠 ✈️ 🗺️ 🎁 🎀 💎 💄 👗 👁️ 💬 ❤️ 💜 📌 🔖 ✅ ❓ 🎯 🚀 🧠 🧪 💼 🗂️'.split(
    ' ',
  );

/** Chooses the icon of a page or notebook. */
export function EmojiPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (emoji: string | null) => void;
}) {
  const [text, setText] = useState('');
  return (
    <div className="ds-emoji">
      <div className="ds-emoji__grid" role="group" aria-label={t.icon}>
        {EMOJI.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-label={emoji}
            aria-pressed={emoji === value}
            onClick={() => onChange(emoji)}
          >
            {emoji}
          </button>
        ))}
      </div>
      <div className="ds-emoji__own">
        <input
          className="ds-field"
          aria-label={t.ownIcon}
          placeholder={t.ownIcon}
          value={text}
          onChange={(e) => {
            const sign = lastSign(e.target.value);
            setText(sign ?? '');
            if (sign) onChange(sign);
          }}
        />
        <Button variant="ghost" disabled={!value} onClick={() => onChange(null)}>
          {t.noIcon}
        </Button>
      </div>
    </div>
  );
}
