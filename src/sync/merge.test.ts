// @vitest-environment node
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeDevice, FakeLog } from '@/test/syncDevices';
import { newId } from '@/lib/ids';
import { collectChanges } from './ops';
import { triggersSql } from './schema';

const NOW = '2026-12-25T00:00:00.000Z';

function addItem(d: FakeDevice, id: string, title = 'x', kind = 'image', text = ''): void {
  d.raw.run(
    `INSERT INTO items (id, kind, title, body, body_text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, kind, title, text ? JSON.stringify({ text }) : null, text || null, NOW, NOW],
  );
}
function addBoard(d: FakeDevice, id: string, kind = 'board'): void {
  d.raw.run('INSERT INTO boards (id, kind, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [
    id,
    kind,
    'Board',
    NOW,
    NOW,
  ]);
}
function place(d: FakeDevice, board: string, item: string, x = 0): void {
  d.raw.run(
    'INSERT OR IGNORE INTO placements (board_id, item_id, x, y, w, h, added_at) VALUES (?, ?, ?, 0, 10, 10, ?)',
    [board, item, x, NOW],
  );
}
function addTerm(d: FakeDevice, id: string, name: string): void {
  d.raw.run(
    "INSERT INTO terms (id, facet, name, name_norm, created_at) VALUES (?, 'tag', ?, ?, ?)",
    [id, name, name.toLowerCase(), NOW],
  );
}
function tag(d: FakeDevice, item: string, term: string): void {
  d.raw.run('INSERT OR IGNORE INTO item_terms (item_id, term_id, added_at) VALUES (?, ?, ?)', [
    item,
    term,
    NOW,
  ]);
}
function addSeries(d: FakeDevice, id: string, part: string): void {
  d.raw.run(
    "INSERT INTO series (id, name, template, created_at, updated_at) VALUES (?, 'S', '{}', ?, ?)",
    [id, NOW, NOW],
  );
  addPart(d, id, part);
}
function addPart(d: FakeDevice, series: string, id: string): void {
  d.raw.run('INSERT INTO series_parts (id, series_id, sort, created_at) VALUES (?, ?, 1, ?)', [
    id,
    series,
    NOW,
  ]);
}
function addNotebook(d: FakeDevice, id: string): void {
  d.raw.run('INSERT INTO notebooks (id, created_at, updated_at) VALUES (?, ?, ?)', [id, NOW, NOW]);
}
function write(d: FakeDevice, board: string, id: string): void {
  d.raw.run(
    "INSERT INTO ink (id, board_id, tool, color, width, points, created_at) VALUES (?, ?, 'pen', '#fff', 3, '[1,2,0.5]', ?)",
    [id, board, NOW],
  );
}
const column = (d: FakeDevice, sql: string): unknown[] =>
  (d.raw.exec(sql)[0]?.values ?? []).map((r) => r[0]);

let log: FakeLog;
let pc: FakeDevice;
let phone: FakeDevice;

beforeEach(async () => {
  log = new FakeLog();
  pc = await FakeDevice.create(1, log);
  addBoard(pc, 'LIB', 'library');
  addItem(pc, 'A', 'first');
  addItem(pc, 'N', '', 'note', 'original');
  addTerm(pc, 'T1', 'red');
  tag(pc, 'A', 'T1');
  place(pc, 'LIB', 'A', 5);
  place(pc, 'LIB', 'N', 50);
  pc.raw.run(
    `INSERT INTO meta (key, value) VALUES ('settings', '{"offlineMode":true,"snapping":false}')`,
  );
  pc.startCapturing();
  phone = await FakeDevice.create(2, log);
  await phone.startFrom(pc);
});

async function settle(...devices: FakeDevice[]): Promise<void> {
  for (let round = 0; round < 2; round++) for (const d of devices) await d.sync();
  const [first, ...others] = await Promise.all(devices.map((d) => d.dump()));
  for (const other of others) expect(other).toBe(first);
}

describe('capture', () => {
  it('has the same triggers in the migration as in the schema', () => {
    const shipped = readFileSync('src/db/migrations/006_sync.sql', 'utf8');
    const newest = readFileSync('src/db/migrations/007_playground.sql', 'utf8');
    for (const trigger of triggersSql().split('\n\n')) {
      const name = trigger.split(' ')[2];
      if (newest.includes(`CREATE TRIGGER ${name} `)) expect(newest).toContain(trigger);
      else expect(shipped).toContain(trigger);
      // One that changed is taken away first.
      if (newest.includes(`CREATE TRIGGER ${name} `) && shipped.includes(`${name} `))
        expect(newest).toContain(`DROP TRIGGER ${name};`);
    }
  });

  it('notes nothing until sync is on', async () => {
    const other = await FakeDevice.create(3, log);
    addItem(other, 'Z');
    other.raw.run("UPDATE items SET title = 'y'");
    expect(column(other, 'SELECT * FROM sync_fields')).toEqual([]);
  });

  it('starts the phone with a copy of the library, but not this computer’s own settings', async () => {
    await settle(pc, phone);
    expect(column(phone, "SELECT value FROM meta WHERE key = 'settings'")).toEqual([
      '{"snapping":false}',
    ]);
  });

  it('ignores columns that stay on the device', async () => {
    phone.raw.run("UPDATE items SET viewed_at = 'now', file_path = 'cloud/x'");
    expect((await collectChanges(phone.db)).ops).toEqual([]);
  });

  it('sends only the field that changed', async () => {
    phone.raw.run("UPDATE items SET title = 'new' WHERE id = 'A'");
    const { ops } = await collectChanges(phone.db);
    expect(ops).toHaveLength(1);
    expect(Object.keys(ops[0].f ?? {})).toEqual(['title']);
  });

  it('keeps a change made while an earlier one was being sent', async () => {
    phone.raw.run("UPDATE items SET title = 'one' WHERE id = 'A'");
    const first = await collectChanges(phone.db);
    phone.raw.run("UPDATE items SET title = 'two' WHERE id = 'A'");
    const { markSent } = await import('./ops');
    await markSent(phone.db, first.sent);
    expect((await collectChanges(phone.db)).ops[0].f?.title.slice(1)).toEqual(['two']);
  });
});

describe('merging', () => {
  it('keeps changes to different fields of the same item', async () => {
    pc.raw.run("UPDATE items SET title = 'from pc' WHERE id = 'A'");
    phone.raw.run("UPDATE items SET why = 'from phone', favorite = 1 WHERE id = 'A'");
    await settle(pc, phone);
    expect(pc.raw.exec("SELECT title, why, favorite FROM items WHERE id = 'A'")[0].values).toEqual([
      ['from pc', 'from phone', 1],
    ]);
  });

  it('lets the latest change win, whoever sends it first', async () => {
    phone.raw.run("UPDATE items SET title = 'older, offline' WHERE id = 'A'");
    await new Promise((r) => setTimeout(r, 5));
    pc.raw.run("UPDATE items SET title = 'newer' WHERE id = 'A'");
    await settle(pc, phone);
    expect(column(phone, "SELECT title FROM items WHERE id = 'A'")).toEqual(['newer']);
  });

  it('keeps both versions of a note written on two devices', async () => {
    pc.raw.run(`UPDATE items SET body = '{"text":"pc"}', body_text = 'pc text' WHERE id = 'N'`);
    phone.raw.run(
      `UPDATE items SET body = '{"text":"ph"}', body_text = 'phone text' WHERE id = 'N'`,
    );
    await settle(pc, phone);
    expect(
      column(pc, "SELECT body_text FROM items WHERE kind = 'note' ORDER BY body_text"),
    ).toEqual(['pc text', 'phone text']);
    expect(column(pc, 'SELECT COUNT(*) FROM placements')).toEqual([3]);
  });

  it('does not copy a note that only one device changed', async () => {
    phone.raw.run(`UPDATE items SET body = '{"text":"b"}', body_text = 'b' WHERE id = 'N'`);
    await settle(pc, phone);
    pc.raw.run(`UPDATE items SET body = '{"text":"c"}', body_text = 'c' WHERE id = 'N'`);
    await settle(pc, phone);
    expect(column(phone, "SELECT body_text FROM items WHERE kind = 'note'")).toEqual(['c']);
  });

  it('merges the same tag made on two devices, with the items of both', async () => {
    addItem(pc, 'B');
    addTerm(pc, 'T5', 'blue');
    tag(pc, 'B', 'T5');
    addTerm(phone, 'T4', 'Blue');
    tag(phone, 'A', 'T4');
    await settle(pc, phone);
    expect(column(pc, "SELECT id FROM terms WHERE name_norm = 'blue'")).toHaveLength(1);
    expect(column(pc, "SELECT item_id FROM item_terms WHERE term_id <> 'T1' ORDER BY 1")).toEqual([
      'A',
      'B',
    ]);
  });

  it('lets two tags swap names', async () => {
    addTerm(phone, 'T2', 'blue');
    phone.raw.run("UPDATE terms SET name_norm = 'x' WHERE id = 'T1'");
    phone.raw.run("UPDATE terms SET name = 'red', name_norm = 'red' WHERE id = 'T2'");
    phone.raw.run("UPDATE terms SET name = 'blue', name_norm = 'blue' WHERE id = 'T1'");
    await settle(pc, phone);
    expect(column(pc, 'SELECT name_norm FROM terms ORDER BY id')).toEqual(['blue', 'red']);
  });

  it('lets a deleted tag be made again with the same name', async () => {
    phone.raw.run("DELETE FROM terms WHERE id = 'T1'");
    addTerm(phone, 'T9', 'red');
    tag(phone, 'A', 'T9');
    await settle(pc, phone);
    expect(column(pc, 'SELECT id FROM terms')).toEqual(['T9']);
    expect(column(pc, 'SELECT term_id FROM item_terms')).toEqual(['T9']);
  });

  it('merges identical connections', async () => {
    const connect = (d: FakeDevice, id: string) =>
      d.raw.run(
        "INSERT INTO manual_connections (id, from_id, to_id, created_at) VALUES (?, 'A', 'N', ?)",
        [id, NOW],
      );
    connect(pc, 'C2');
    connect(phone, 'C1');
    await settle(pc, phone);
    expect(column(pc, 'SELECT id FROM manual_connections')).toHaveLength(1);
  });

  it('drops a tag that was put on an item deleted for good elsewhere', async () => {
    pc.raw.run("DELETE FROM items WHERE id = 'A'");
    addTerm(phone, 'T2', 'blue');
    tag(phone, 'A', 'T2');
    phone.raw.run("UPDATE items SET title = 'still here?' WHERE id = 'A'");
    await settle(pc, phone);
    expect(column(phone, "SELECT id FROM items WHERE id = 'A'")).toEqual([]);
  });

  it('brings a row back when its deletion is undone', async () => {
    phone.raw.run("DELETE FROM placements WHERE item_id = 'A'");
    await settle(pc, phone);
    expect(column(pc, "SELECT x FROM placements WHERE item_id = 'A'")).toEqual([]);
    place(phone, 'LIB', 'A', 77);
    await settle(pc, phone);
    expect(column(pc, "SELECT x FROM placements WHERE item_id = 'A'")).toEqual([77]);
  });

  it('shares only the library’s own settings', async () => {
    pc.raw.run(
      `UPDATE meta SET value = '{"offlineMode":false,"snapping":true,"likedColors":["#FF0000"]}' WHERE key = 'settings'`,
    );
    await settle(pc, phone);
    expect(column(phone, "SELECT value FROM meta WHERE key = 'settings'")).toEqual([
      '{"snapping":true,"likedColors":["#FF0000"]}',
    ]);
  });

  it('shares series, notebooks and writing, and what is in them', async () => {
    addSeries(pc, 'S', 'P');
    pc.raw.run("UPDATE items SET part_id = 'P' WHERE id = 'A'");
    addNotebook(phone, 'B');
    phone.raw.run("UPDATE items SET notebook_id = 'B', page_sort = 2 WHERE id = 'N'");
    addBoard(phone, 'MOOD');
    write(phone, 'MOOD', 'L1');
    await settle(pc, phone);
    expect(column(phone, "SELECT part_id FROM items WHERE id = 'A'")).toEqual(['P']);
    expect(column(pc, "SELECT notebook_id FROM items WHERE id = 'N'")).toEqual(['B']);
    expect(column(pc, 'SELECT points FROM ink')).toEqual(['[1,2,0.5]']);
  });

  it('drops what was put into something that was deleted for good elsewhere', async () => {
    addSeries(pc, 'S', 'P');
    addBoard(pc, 'MOOD');
    await settle(pc, phone);
    pc.raw.run("DELETE FROM series WHERE id = 'S'");
    pc.raw.run("DELETE FROM boards WHERE id = 'MOOD'");
    addPart(phone, 'S', 'P2');
    phone.raw.run("UPDATE items SET part_id = 'P2' WHERE id = 'A'");
    write(phone, 'MOOD', 'L1');
    await settle(pc, phone);
    for (const d of [pc, phone]) {
      expect(column(d, 'SELECT id FROM items')).toHaveLength(2);
      expect(column(d, 'SELECT "table" FROM pragma_foreign_key_check')).toEqual([]);
    }
  });

  it('sends a lot in several goes', async () => {
    for (let i = 0; i < 300; i++) addItem(phone, `M${String(i).padStart(3, '0')}`, 'many');
    await phone.sync(5000);
    expect(log.entries.length).toBeGreaterThan(5);
    await settle(pc, phone);
  });
});

/** A small seeded generator, so a failure can be repeated. */
function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('three devices making random changes, often offline', () => {
  for (let seed = 1; seed <= 25; seed++) {
    it(`ends with the same library everywhere (${seed})`, async () => {
      const rnd = random(seed);
      const pick = <T>(list: T[]): T | undefined => list[Math.floor(rnd() * list.length)];
      const tablet = await FakeDevice.create(3, log);
      await tablet.startFrom(pc);
      const devices = [pc, phone, tablet];
      const names = ['red', 'blue', 'green', 'poster', 'type'];

      for (let step = 0; step < 260; step++) {
        const d = devices[Math.floor(rnd() * 3)];
        const id = (sql: string) => pick(column(d, sql) as string[]) ?? null;
        const item = id('SELECT id FROM items');
        const other = id('SELECT id FROM items');
        const term = id('SELECT id FROM terms');
        const board = id("SELECT id FROM boards WHERE kind = 'board'") ?? 'LIB';
        const series = id('SELECT id FROM series');
        const part = id('SELECT id FROM series_parts');
        const notebook = id('SELECT id FROM notebooks');
        const line = id('SELECT id FROM ink');
        const roll = Math.floor(rnd() * 23);
        const name = pick(names) ?? 'red';
        const free = column(d, `SELECT 1 FROM terms WHERE name_norm = '${name}'`).length === 0;
        if (roll === 0 || !item) addItem(d, newId(), `t${step}`);
        else if (roll === 1) addItem(d, newId(), '', 'note', `text ${step}`);
        else if (roll === 2)
          d.raw.run('UPDATE items SET title = ? WHERE id = ?', [`t${step}`, item]);
        else if (roll === 3)
          d.raw.run('UPDATE items SET favorite = 1 - favorite, sorted_at = ? WHERE id = ?', [
            `s${step}`,
            item,
          ]);
        else if (roll === 4)
          d.raw.run("UPDATE items SET body_text = ?, body = ? WHERE id = ? AND kind = 'note'", [
            `text ${step}`,
            `{"t":${step}}`,
            item,
          ]);
        else if (roll === 5) d.raw.run('UPDATE items SET deleted_at = ? WHERE id = ?', [NOW, item]);
        else if (roll === 6 && rnd() < 0.5) d.raw.run('DELETE FROM items WHERE id = ?', [item]);
        else if (roll === 7) place(d, board, item, step);
        else if (roll === 8)
          d.raw.run('UPDATE placements SET x = ?, y = ? WHERE item_id = ?', [step, step, item]);
        else if (roll === 9) d.raw.run('DELETE FROM placements WHERE item_id = ?', [item]);
        else if (roll === 10 && free) addTerm(d, newId(), name);
        else if (roll === 11 && term) tag(d, item, term);
        else if (roll === 12 && term)
          d.raw.run('DELETE FROM item_terms WHERE item_id = ? AND term_id = ?', [item, term]);
        else if (roll === 13 && term && rnd() < 0.4)
          d.raw.run('DELETE FROM terms WHERE id = ?', [term]);
        else if (roll === 14 && term && free)
          d.raw.run('UPDATE terms SET name = ?, name_norm = ? WHERE id = ?', [name, name, term]);
        else if (roll === 15 && other && other !== item)
          d.raw.run(
            'INSERT OR IGNORE INTO manual_connections (id, from_id, to_id, created_at) VALUES (?, ?, ?, ?)',
            [newId(), item, other, NOW],
          );
        else if (roll === 16) {
          if (rnd() < 0.7) addBoard(d, newId());
          else if (board !== 'LIB') {
            d.raw.run('DELETE FROM boards WHERE id = ?', [board]);
          }
        } else if (roll === 17) addSeries(d, newId(), newId());
        else if (roll === 18 && series) {
          if (rnd() < 0.8) addPart(d, series, newId());
          else d.raw.run('DELETE FROM series WHERE id = ?', [series]);
        } else if (roll === 19 && part) {
          if (rnd() < 0.8) d.raw.run('UPDATE items SET part_id = ? WHERE id = ?', [part, item]);
          else d.raw.run('DELETE FROM series_parts WHERE id = ?', [part]);
        } else if (roll === 20) {
          if (!notebook || rnd() < 0.3) addNotebook(d, newId());
          else if (rnd() < 0.8)
            d.raw.run('UPDATE items SET notebook_id = ?, page_sort = ? WHERE id = ?', [
              notebook,
              step,
              item,
            ]);
          else d.raw.run('DELETE FROM notebooks WHERE id = ?', [notebook]);
        } else if (roll === 21) write(d, board, newId());
        else if (roll === 22 && line) {
          if (rnd() < 0.6) d.raw.run('UPDATE ink SET width = ? WHERE id = ?', [step, line]);
          else d.raw.run('DELETE FROM ink WHERE id = ?', [line]);
        }
        if (rnd() < 0.06) await d.sync(rnd() < 0.5 ? 400 : undefined);
      }
      await settle(...devices);

      // A device that joins now gets the same library.
      const late = await FakeDevice.create(4, log);
      await late.startFrom(phone);
      expect(await late.dump()).toBe(await pc.dump());
      for (const d of devices)
        expect(column(d, 'SELECT "table" FROM pragma_foreign_key_check')).toEqual([]);
    });
  }
});
