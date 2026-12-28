import { logger } from '@/lib/logger';
import type { Command } from './types';

/** Runs them in order. When one fails, what the others did is taken back, so it is all or nothing. */
async function runAll(commands: Command[], way: 'do' | 'undo'): Promise<void> {
  const back = way === 'do' ? 'undo' : 'do';
  const done: Command[] = [];
  try {
    for (const c of commands) {
      await c[way]();
      done.push(c);
    }
  } catch (err) {
    for (const c of done.reverse()) {
      try {
        await c[back]();
      } catch (again) {
        logger.error(`Taking back "${c.label}" failed`, again);
      }
    }
    throw err;
  }
}

/** Several commands as one undo step (Patch 2 · E2): `do` runs them in order, `undo` in reverse. */
export function createCompositeCommand(label: string, commands: Command[]): Command {
  return {
    label,
    do: () => runAll(commands, 'do'),
    undo: () => runAll([...commands].reverse(), 'undo'),
  };
}
