/** Pages that are open for writing. Something else that writes on a page (Claude) first has what the
 * owner typed a moment ago saved. */
const drafts = new Map<string, () => Promise<void>>();

export function keepDraft(pageId: string, save: () => Promise<void>): () => void {
  drafts.set(pageId, save);
  return () => {
    if (drafts.get(pageId) === save) drafts.delete(pageId);
  };
}

export async function savePageDraft(pageId: string): Promise<void> {
  await drafts.get(pageId)?.();
}
