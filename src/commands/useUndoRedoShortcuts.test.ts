import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useHistoryStore } from './history';
import { installUndoRedo } from './useUndoRedoShortcuts';
import { useToastStore } from '@/state/toastStore';

const undone = vi.fn();
let remove: () => void;

beforeEach(async () => {
  vi.clearAllMocks();
  useToastStore.setState({ toasts: [] });
  useHistoryStore.setState({ past: [], future: [] });
  remove = installUndoRedo();
  await useHistoryStore.getState().execute({ label: 'Add', do: () => undefined, undo: undone });
});
afterEach(() => {
  remove();
  document.body.replaceChildren();
});

function field<K extends 'input' | 'div'>(tag: K): HTMLElementTagNameMap[K] {
  const el = document.body.appendChild(document.createElement(tag));
  el.focus();
  return el;
}
const ctrlZ = async (el: Element): Promise<void> => {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
  await new Promise((done) => setTimeout(done));
};

it('takes back the last change when nothing was typed in the field', async () => {
  const input = field('input');
  await ctrlZ(input);
  expect(undone).toHaveBeenCalledTimes(1);
  expect(document.activeElement).not.toBe(input);
});

it('leaves typing to the field, until it became a change', async () => {
  const input = field('input');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await ctrlZ(input);
  expect(undone).not.toHaveBeenCalled();
  await useHistoryStore.getState().execute({ label: 'Tag', do: () => undefined, undo: undone });
  await ctrlZ(input);
  expect(undone).toHaveBeenCalledTimes(1);
});

it('never takes Ctrl+Z from a page or a note', async () => {
  const page = field('div');
  Object.defineProperty(page, 'isContentEditable', { value: true }); // jsdom has none
  await ctrlZ(page);
  expect(undone).not.toHaveBeenCalled();
});

it('says so when there is nothing to undo', async () => {
  useHistoryStore.setState({ past: [], future: [] });
  await ctrlZ(document.body);
  expect(useToastStore.getState().toasts).toHaveLength(1);
});
