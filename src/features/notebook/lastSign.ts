/** The last sign in a text, whole: many emoji are several characters. */
export function lastSign(text: string): string | null {
  const signs = [...new Intl.Segmenter().segment(text.trim())].map((s) => s.segment);
  return signs.at(-1) ?? null;
}
