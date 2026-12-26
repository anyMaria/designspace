import {
  CanvasTextMetrics,
  Container,
  Graphics,
  Sprite,
  Text,
  TextStyle,
  Texture,
  type TextStyleOptions,
} from 'pixi.js';
import { colors, fonts, noteColors, noteTextColor, pageGeometry as G } from '@/design/tokens';

/** A notebook page on a map: a small preview of it, like the card of a book. */
export interface PageSpec {
  title: string;
  icon: string | null;
  /** How the page goes on after its title. */
  text: string;
  /** The first picture on the page. */
  picture: string | null;
  notebook: string;
  notebookColor: number;
}

/** A text of at most `lines` lines, with … where it is cut. */
function lines(value: string, width: number, most: number, options: TextStyleOptions): Text {
  const style = new TextStyle({
    fontFamily: fonts.ui,
    wordWrap: true,
    wordWrapWidth: width,
    breakWords: true,
    ...options,
  });
  const all = CanvasTextMetrics.measureText(value, style).lines;
  const shown = all.slice(0, most);
  if (all.length > most) shown[most - 1] = `${shown[most - 1].trimEnd().slice(0, -1)}…`;
  const text = new Text({ text: shown.join('\n'), style });
  text.eventMode = 'none';
  return text;
}

async function loadPicture(url: string): Promise<Texture | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return Texture.from(await createImageBitmap(await res.blob()), true);
  } catch {
    return null; // the page then shows without it
  }
}

/** Draws the page into `container` (its origin is the card's top-left), instead of what was there.
 * `onPicture` is called when the picture has arrived and must be shown. */
export function drawPage(
  container: Container,
  { w, h }: { w: number; h: number },
  spec: PageSpec,
  onPicture: () => void,
): void {
  for (const child of container.removeChildren()) child.destroy({ children: true });
  const left = G.spine + G.pad;
  const width = Math.max(1, w - left - G.pad);
  const pictureH = spec.picture ? Math.round(h * G.pictureShare) : 0;

  const paper = new Graphics()
    .roundRect(0, 0, w, h, G.radius)
    .fill(noteColors.cream)
    .rect(0, 0, G.spine, h)
    .fill(spec.notebookColor)
    .rect(G.spine - 1, 0, 1, h)
    .fill({ color: noteTextColor, alpha: 0.18 });
  if (pictureH) paper.rect(G.spine, 0, w - G.spine, pictureH).fill(colors.surface3);
  const inside = new Container();
  inside.addChild(paper);
  const mask = new Graphics().roundRect(0, 0, w, h, G.radius).fill(0xffffff);
  inside.mask = mask;
  container.addChild(inside, mask);

  const footer = lines(spec.notebook, width, 1, {
    fontSize: G.footerSize,
    fontWeight: '600',
    fill: noteTextColor,
  });
  footer.alpha = 0.6;
  footer.position.set(left, h - G.pad - footer.height);
  let y = pictureH + G.pad;
  const title = lines([spec.icon, spec.title].filter(Boolean).join(' '), width, 2, {
    fontSize: G.titleSize,
    lineHeight: G.titleSize * 1.2,
    fontWeight: '700',
    fill: noteTextColor,
  });
  title.position.set(left, y);
  y += title.height + G.gap;
  inside.addChild(title, footer);
  const room = Math.floor((footer.y - G.gap - y) / G.lineHeight);
  if (spec.text && room > 0) {
    const text = lines(spec.text, width, room, {
      fontSize: G.textSize,
      lineHeight: G.lineHeight,
      fontWeight: '500',
      fill: noteTextColor,
    });
    text.alpha = 0.8;
    text.position.set(left, y);
    inside.addChild(text);
  }

  if (!spec.picture) return;
  void loadPicture(spec.picture).then((texture) => {
    if (!texture) return;
    if (inside.destroyed) return texture.destroy(true);
    const picture = new Sprite(texture);
    const room = { w: w - G.spine, h: pictureH };
    const scale = Math.max(room.w / texture.width, room.h / texture.height);
    picture.scale.set(scale);
    picture.position.set(
      G.spine + (room.w - texture.width * scale) / 2,
      (room.h - texture.height * scale) / 2,
    );
    const frame = new Graphics().rect(G.spine, 0, room.w, room.h).fill(0xffffff);
    picture.mask = frame;
    picture.on('destroyed', () => texture.destroy(true));
    inside.addChild(picture, frame);
    onPicture();
  });
}

/** Changes when the page has to be drawn again. */
export function pageDrawKey(size: { w: number; h: number }, spec: PageSpec): string {
  return JSON.stringify([size.w, size.h, spec]);
}
