import { HLC_RE, SPACE_PART_RE, type Fields, type Row, type SpaceAuth, type SyncRequest, type SyncResponse } from '@unstuck/shared';
import { describe, expect, it } from 'vitest';
import {
  Clock,
  TASK_FIELDS,
  applyRemote,
  codeToSecret,
  deriveKeys,
  emptyState,
  markSent,
  materialize,
  newSecret,
  noteLocal,
  openValue,
  sealValue,
  secretToCode,
  unsent,
} from '../src/backup';
import { newId, type Task } from '../src/model';
import { memorySecrets } from './memorySecrets';
import { SyncCodeError, Syncer, type SyncStatus } from '../src/sync';

const task = (title: string, extra: Partial<Task> = {}): Task => ({
  id: newId(),
  title,
  bucket: 'now',
  energy: 'medium',
  minutes: null,
  steps: [],
  spice: 3,
  mode: '',
  done: false,
  created: 1,
  touched: 1,
  ...extra,
});

/* ---------------- recovery code and keys ---------------- */

describe('recovery code', () => {
  it('round-trips, is grouped, and forgives case, spaces and look-alike letters', async () => {
    for (let i = 0; i < 50; i++) {
      const s = newSecret();
      const code = await secretToCode(s);
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/);
      expect(await codeToSecret(code)).toEqual(s);
      expect(await codeToSecret(` ${code.toLowerCase().replace(/-/g, ' ')} `)).toEqual(s);
      expect(await codeToSecret(code.replace(/0/g, 'O').replace(/1/g, 'I'))).toEqual(s);
    }
  });

  it('catches typos with its checksum', async () => {
    let caught = 0;
    let tries = 0;
    for (let i = 0; i < 40; i++) {
      const code = (await secretToCode(newSecret())).replace(/-/g, '');
      for (const pos of [0, 7, 13, 20, 25]) {
        const ch = code[pos] === 'A' ? 'B' : 'A';
        tries++;
        if ((await codeToSecret(code.slice(0, pos) + ch + code.slice(pos + 1))) === null) caught++;
      }
    }
    // A 10-bit checksum misses about 1 typo in 1,000.
    expect(caught / tries).toBeGreaterThan(0.98);
    expect(await codeToSecret('ABCD')).toBeNull();
    expect(await codeToSecret('')).toBeNull();
    expect(await codeToSecret('ÄBCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345')).toBeNull();
  });

  it('derives the same backup id and key from the same code, and nothing shared between codes', async () => {
    const s = newSecret();
    const a = await deriveKeys(s);
    const b = await deriveKeys(new Uint8Array(s));
    expect(a.space).toBe(b.space);
    expect(a.key).toBe(b.key);
    expect(a.space).toMatch(SPACE_PART_RE);
    expect(a.key).toMatch(SPACE_PART_RE);
    expect(a.space).not.toBe(a.key);
    const c = await deriveKeys(newSecret());
    expect(c.space).not.toBe(a.space);
  });
});

describe('field encryption', () => {
  it('round-trips any JSON and hides it', async () => {
    const { enc } = await deriveKeys(newSecret());
    const value = { steps: [{ t: 'Open the laptop 🙂', done: false, at: 0 }] };
    const sealed = await sealValue(enc, 'task', 'task_0001', 'steps', value);
    expect(sealed.startsWith('e1.')).toBe(true);
    expect(sealed).not.toContain('laptop');
    expect(await openValue(enc, 'task', 'task_0001', 'steps', sealed)).toEqual(value);
    // Same value twice encrypts differently (random IV).
    expect(await sealValue(enc, 'task', 'task_0001', 'steps', value)).not.toBe(sealed);
  });

  it('refuses a value moved to another task or field, a wrong key, or any tampering', async () => {
    const { enc } = await deriveKeys(newSecret());
    const other = (await deriveKeys(newSecret())).enc;
    const sealed = await sealValue(enc, 'task', 'task_0001', 'title', 'Taxes');
    await expect(openValue(enc, 'task', 'task_0002', 'title', sealed)).rejects.toThrow();
    await expect(openValue(enc, 'task', 'task_0001', 'bucket', sealed)).rejects.toThrow();
    await expect(openValue(other, 'task', 'task_0001', 'title', sealed)).rejects.toThrow();
    const flipped = sealed.slice(0, 20) + (sealed[20] === 'A' ? 'B' : 'A') + sealed.slice(21);
    await expect(openValue(enc, 'task', 'task_0001', 'title', flipped)).rejects.toThrow();
    await expect(openValue(enc, 'task', 'task_0001', 'title', 'plain')).rejects.toThrow();
    await expect(openValue(enc, 'task', 'task_0001', 'title', 42)).rejects.toThrow();
  });
});

describe('clock', () => {
  it('always moves forward, even if the phone clock goes back', () => {
    const c = new Clock('nodeA');
    const a = c.stamp(1000);
    const b = c.stamp(900);
    const d = c.stamp(1000);
    expect(a < b && b < d).toBe(true);
    expect(a).toMatch(HLC_RE);
  });

  it('sorts after clocks seen from other phones, but ignores ones absurdly far ahead', () => {
    const c = new Clock('nodeA');
    c.seen('0000000005000-0003-nodeB', 1000);
    expect(c.stamp(1000) > '0000000005000-0003-nodeB').toBe(true);
    const before = c.stamp(1000);
    c.seen('9999999999999-0000-evil1', 1000);
    expect(c.stamp(1000).slice(0, 13)).toBe(before.slice(0, 13));
  });
});

describe('merge rules', () => {
  it('stamps only fields that changed, tombstones removed tasks and undeletes restored ones', () => {
    const st = emptyState('nodeA');
    const clock = new Clock('nodeA');
    const t = task('Taxes');
    expect(noteLocal(st, [t], clock, 10)).toBe(true);
    // Fields with nothing in them (no due date, not finished) are not worth sending.
    const filled = TASK_FIELDS.filter((f) => t[f] !== undefined && t[f] !== null);
    expect(Object.keys(unsent(st)[0]!.fields).sort()).toEqual([...filled, 'deleted'].sort());
    markSent(st, unsent(st));
    expect(noteLocal(st, [t], clock, 20)).toBe(false);
    t.title = 'Do the taxes';
    noteLocal(st, [t], clock, 30);
    expect(Object.keys(unsent(st)[0]!.fields)).toEqual(['title']);
    markSent(st, unsent(st));
    noteLocal(st, [], clock, 40);
    expect(unsent(st)[0]!.fields.deleted!.value).toBe(true);
    noteLocal(st, [t], clock, 50);
    expect(unsent(st)[0]!.fields.deleted!.value).toBe(false);
  });

  it('carries a due date to another phone, and clearing it carries too', () => {
    const a = emptyState('aaaaaaaa');
    const ca = new Clock('aaaaaaaa');
    const b = emptyState('bbbbbbbb');
    const cb = new Clock('bbbbbbbb');
    const t: Task = { ...task('Rent form'), due: '2026-06-16' };
    const send = (now: number): Task[] => {
      const out = unsent(a);
      markSent(a, out);
      const rows = out.map((o) => ({ id: o.id, fields: Object.fromEntries(Object.entries(o.fields).map(([f, x]) => [f, { v: x.value, h: x.h }])) }));
      return materialize(b, [], applyRemote(b, rows, cb, now));
    };
    noteLocal(a, [t], ca, 10);
    expect(send(10)[0]!.due).toBe('2026-06-16');
    delete t.due;
    noteLocal(a, [t], ca, 20);
    expect(send(20)[0]!.due).toBeUndefined();
  });

  it('a phone that never saw a field does not erase it for the others', () => {
    const st = emptyState('aaaaaaaa');
    const clock = new Clock('aaaaaaaa');
    const t = task('Rent form');
    noteLocal(st, [t], clock, 10);
    expect(st.rows[t.id]!.due).toBeUndefined();
    const touched = applyRemote(st, [{ id: t.id, fields: { due: { v: '2026-06-16', h: '0000000000005-0000-bbbbbbbb' } } }], clock, 20);
    expect(materialize(st, [t], touched)[0]!.due).toBe('2026-06-16');
  });

  it('a field edited while sending stays unsent', () => {
    const st = emptyState('nodeA');
    const clock = new Clock('nodeA');
    const t = task('A');
    noteLocal(st, [t], clock, 10);
    const inFlight = unsent(st);
    t.title = 'B';
    noteLocal(st, [t], clock, 11);
    markSent(st, inFlight);
    expect(unsent(st)).toHaveLength(1);
    expect(unsent(st)[0]!.fields.title!.value).toBe('B');
  });

  it('an older remote value never overwrites a newer local one', () => {
    const st = emptyState('nodeA');
    const clock = new Clock('nodeA');
    const t = task('Local');
    noteLocal(st, [t], clock, 5000);
    const touched = applyRemote(st, [{ id: t.id, fields: { title: { v: 'Old', h: '0000000001000-0000-nodeB' } } }], clock, 5000);
    expect(touched.size).toBe(0);
    expect(materialize(st, [t], new Set([t.id]))[0]!.title).toBe('Local');
  });

  it('rebuilds tasks from remote fields with the same cleaning as stored data', () => {
    const st = emptyState('nodeA');
    const clock = new Clock('nodeA');
    const id = newId();
    applyRemote(
      st,
      [{ id, fields: { title: { v: 'x'.repeat(2000), h: '0000000001000-0000-nodeB' }, bucket: { v: 'nonsense', h: '0000000001000-0000-nodeB' } } }],
      clock,
      2000,
    );
    const [t] = materialize(st, [], new Set([id]));
    expect(t!.title.length).toBe(300);
    expect(t!.bucket).toBe('soon');
    // No title: nothing usable, left out.
    const id2 = newId();
    applyRemote(st, [{ id: id2, fields: { bucket: { v: 'now', h: '0000000001000-0000-nodeB' } } }], clock, 2000);
    expect(materialize(st, [], new Set([id2]))).toEqual([]);
  });
});

/* ---------------- two phones and a server ---------------- */

/** An in-memory server with the same rules as the real one (see worker/src/space.ts). */
class FakeServer {
  spaces = new Map<string, { key: string; seq: number; rows: Map<string, Row> }>();
  calls = 0;
  offline = false;
  async sync(req: SyncRequest, pro: boolean): Promise<SyncResponse> {
    this.calls++;
    if (this.offline) throw Object.assign(new Error('offline'), { kind: 'offline' });
    if ((req.create || req.changes.length) && !pro) throw Object.assign(new Error('pro'), { code: 'pro_required' });
    let sp = this.spaces.get(req.space);
    if (!sp) {
      if (!req.create) throw Object.assign(new Error('nf'), { code: 'not_found' });
      sp = { key: req.key, seq: 0, rows: new Map() };
      this.spaces.set(req.space, sp);
    }
    if (sp.key !== req.key) throw Object.assign(new Error('forbidden'), { code: 'forbidden' });
    for (const c of req.changes) {
      const cur = sp.rows.get(c.id);
      const fields: Fields = { ...cur?.fields };
      let changed = false;
      for (const [f, fv] of Object.entries(c.fields))
        if (!fields[f] || fv.h > fields[f].h) {
          fields[f] = fv;
          changed = true;
        }
      if (changed) sp.rows.set(c.id, { kind: c.kind, id: c.id, fields, seq: ++sp.seq });
    }
    const page = [...sp.rows.values()].filter((r) => r.seq > req.since).sort((a, b) => a.seq - b.seq);
    const PAGE = 3;
    const more = page.length > PAGE;
    const rows = structuredClone(page.slice(0, PAGE));
    return { seq: more ? rows[rows.length - 1]!.seq : sp.seq, more, rows };
  }
  async del(a: SpaceAuth): Promise<void> {
    const sp = this.spaces.get(a.space);
    if (sp && sp.key !== a.key) throw Object.assign(new Error('forbidden'), { code: 'forbidden' });
    this.spaces.delete(a.space);
  }
}

class Phone {
  tasks: Task[] = [];
  state: unknown = null;
  pro = true;
  t = 1_700_000_000_000;
  statuses: SyncStatus[] = [];
  secrets = memorySecrets();
  syncer: Syncer;
  constructor(server: FakeServer) {
    this.syncer = new Syncer({
      transport: { sync: (r) => server.sync(r, this.pro), deleteSpace: (a) => server.del(a) },
      secrets: this.secrets,
      loadState: () => this.state,
      saveState: (s) => (this.state = s ? structuredClone(s) : null),
      tasks: () => this.tasks,
      setTasks: (t) => (this.tasks = t),
      canWrite: () => this.pro,
      now: () => (this.t += 1000),
      onStatus: (s) => this.statuses.push(s),
    });
  }
  titles(): string[] {
    return this.tasks.map((t) => t.title).sort();
  }
}

describe('backup between two phones', () => {
  it('turns on, joins with the code, and keeps both phones’ edits', async () => {
    const server = new FakeServer();
    const phone = new Phone(server);
    const tablet = new Phone(server);
    phone.tasks = [task('Taxes', { steps: [{ t: 'Find the forms', done: false, at: 0 }] }), task('Email Sam'), task('Laundry'), task('Call mum')];
    tablet.tasks = [task('Water plants')];

    const code = await phone.syncer.enable();
    expect(await phone.syncer.code()).toBe(code);
    // Nothing readable reached the server.
    expect(JSON.stringify([...server.spaces.values()].map((s) => [...s.rows.values()]))).not.toMatch(/Taxes|forms|Sam/);

    expect(await tablet.syncer.join(code.toLowerCase())).toBe(4);
    expect(tablet.titles()).toEqual(['Call mum', 'Email Sam', 'Laundry', 'Taxes', 'Water plants']);
    await phone.syncer.run();
    expect(phone.titles()).toEqual(tablet.titles());

    // Both edit the same task at once: one renames it, the other ticks a step.
    phone.tasks.find((t) => t.title === 'Taxes')!.title = 'Do the taxes';
    tablet.tasks.find((t) => t.title === 'Taxes')!.steps[0]!.done = true;
    await phone.syncer.run();
    await tablet.syncer.run();
    await phone.syncer.run();
    for (const p of [phone, tablet]) {
      const t = p.tasks.find((x) => x.title === 'Do the taxes')!;
      expect(t.steps[0]!.done).toBe(true);
    }

    // A delete travels too.
    phone.tasks = phone.tasks.filter((t) => t.title !== 'Laundry');
    await phone.syncer.run();
    await tablet.syncer.run();
    expect(tablet.titles()).not.toContain('Laundry');
  });

  it('pages through a large backup when joining', async () => {
    const server = new FakeServer();
    const phone = new Phone(server);
    phone.tasks = Array.from({ length: 25 }, (_, i) => task(`Task ${i}`));
    const code = await phone.syncer.enable();
    const tablet = new Phone(server);
    await tablet.syncer.join(code);
    expect(tablet.tasks).toHaveLength(25);
  });

  it('a mistyped code is caught on the phone; an unknown one by the server', async () => {
    const server = new FakeServer();
    const p = new Phone(server);
    await expect(p.syncer.join('1234-5678')).rejects.toBeInstanceOf(SyncCodeError);
    await expect(p.syncer.join(await secretToCode(newSecret()))).rejects.toMatchObject({ code: 'not_found' });
    expect(p.syncer.on).toBe(false);
    expect(await p.secrets.get('backup')).toBeNull();
  });

  it('turning on fails cleanly offline: nothing saved, can try again', async () => {
    const server = new FakeServer();
    const p = new Phone(server);
    p.tasks = [task('A')];
    server.offline = true;
    await expect(p.syncer.enable()).rejects.toThrow();
    expect(p.syncer.on).toBe(false);
    expect(await p.secrets.get('backup')).toBeNull();
    server.offline = false;
    await expect(p.syncer.enable()).resolves.toMatch(/-/);
  });

  it('offline edits are kept and sent once back online', async () => {
    const server = new FakeServer();
    const p = new Phone(server);
    p.tasks = [task('A')];
    const code = await p.syncer.enable();
    server.offline = true;
    p.tasks.push(task('B'));
    await p.syncer.run();
    expect(p.syncer.status.problem).toBe('offline');
    server.offline = false;
    await p.syncer.run();
    expect(p.syncer.status.problem).toBeNull();
    const q = new Phone(server);
    await q.syncer.join(code);
    expect(q.titles()).toEqual(['A', 'B']);
  });

  it('survives a restart: the secret and state reload', async () => {
    const server = new FakeServer();
    const p = new Phone(server);
    p.tasks = [task('A')];
    await p.syncer.enable();
    // A fresh Syncer over the same stored secret and state, as after the app restarts.
    const s2 = new Syncer({
      transport: { sync: (q) => server.sync(q, true), deleteSpace: (a) => server.del(a) },
      secrets: p.secrets,
      loadState: () => p.state,
      saveState: () => {},
      tasks: () => p.tasks,
      setTasks: () => {},
      canWrite: () => true,
      now: () => Date.now(),
    });
    await s2.init();
    expect(s2.on).toBe(true);
    const calls = server.calls;
    await s2.run();
    expect(server.calls).toBe(calls + 1);
    expect(s2.status.problem).toBeNull();
  });

  it('without Pro a phone still restores, but does not upload', async () => {
    const server = new FakeServer();
    const phone = new Phone(server);
    phone.tasks = [task('A')];
    const code = await phone.syncer.enable();
    const lapsed = new Phone(server);
    lapsed.pro = false;
    lapsed.tasks = [task('Local only')];
    await lapsed.syncer.join(code);
    expect(lapsed.titles()).toEqual(['A', 'Local only']);
    await lapsed.syncer.run();
    expect(lapsed.syncer.status.problem).toBe('pro');
    await phone.syncer.run();
    expect(phone.titles()).toEqual(['A']);
  });

  it('deleting the backup stops every phone, which then says so', async () => {
    const server = new FakeServer();
    const phone = new Phone(server);
    const tablet = new Phone(server);
    phone.tasks = [task('A')];
    const code = await phone.syncer.enable();
    await tablet.syncer.join(code);
    await phone.syncer.disable(true);
    expect(phone.syncer.on).toBe(false);
    expect(await phone.secrets.get('backup')).toBeNull();
    await tablet.syncer.run();
    expect(tablet.syncer.status.problem).toBe('gone');
    // Tasks stay on the phone.
    expect(tablet.titles()).toEqual(['A']);
  });

  it('turning backup off while it runs leaves it off, with nothing taken in', async () => {
    const server = new FakeServer();
    const phone = new Phone(server);
    const tablet = new Phone(server);
    phone.tasks = [task('A')];
    await tablet.syncer.join(await phone.syncer.enable());
    phone.tasks.push(task('B'));
    await phone.syncer.run();

    // Hold the server's answer until backup has been turned off.
    const sync = server.sync.bind(server);
    let answer = (): void => {};
    const waiting = new Promise<void>((asked) => {
      server.sync = async (req, pro) => {
        const response = await sync(req, pro);
        await new Promise<void>((resolve) => {
          answer = resolve;
          asked();
        });
        return response;
      };
    });
    const running = tablet.syncer.run();
    await waiting;
    await tablet.syncer.disable(false);
    answer();
    await running;
    expect(tablet.syncer.status).toMatchObject({ on: false, busy: false, problem: null, lastOk: null });
    expect(tablet.state).toBeNull();
    expect(tablet.titles()).toEqual(['A']);
  });

  describe('putting two backups together', () => {
    /** Two phones, each with a backup of its own. */
    async function twoBackups() {
      const server = new FakeServer();
      const phone = new Phone(server);
      const tablet = new Phone(server);
      phone.tasks = [task('Taxes'), task('Laundry')];
      tablet.tasks = [task('Water plants')];
      const [phoneCode, tabletCode] = [await phone.syncer.enable(), await tablet.syncer.enable()];
      return { server, phone, tablet, phoneCode, tabletCode };
    }
    const everything = ['Laundry', 'Taxes', 'Water plants'];

    it('gives both phones every task, and leaves the old backup as it was', async () => {
      const { server, phone, tablet, phoneCode, tabletCode } = await twoBackups();
      expect(await phone.syncer.join(tabletCode)).toBe(1);
      expect(await phone.syncer.code()).toBe(tabletCode);
      await tablet.syncer.run();
      expect(phone.titles()).toEqual(everything);
      expect(tablet.titles()).toEqual(everything);
      // From here on they stay in step.
      tablet.tasks.push(task('Email Sam'));
      await tablet.syncer.run();
      await phone.syncer.run();
      expect(phone.titles()).toContain('Email Sam');

      const other = new Phone(server);
      await other.syncer.join(phoneCode);
      expect(other.titles()).toEqual(['Laundry', 'Taxes']);
    });

    it('brings along what another phone added to the old backup', async () => {
      const { server, phone, tabletCode, phoneCode } = await twoBackups();
      const other = new Phone(server);
      await other.syncer.join(phoneCode);
      other.tasks.push(task('Call mum'));
      await other.syncer.run();
      await phone.syncer.join(tabletCode);
      expect(phone.titles()).toEqual(['Call mum', ...everything]);
    });

    it('keeps the newest edits of a task that is in both', async () => {
      const { phone, tablet, tabletCode } = await twoBackups();
      const shared = { ...task('Old title'), id: newId() };
      tablet.tasks.push({ ...shared });
      phone.tasks.push({ ...shared });
      await tablet.syncer.run();
      await phone.syncer.run();
      // Renamed on the tablet, then given a time on the phone.
      tablet.t += 60_000;
      tablet.tasks.find((t) => t.id === shared.id)!.title = 'New title';
      await tablet.syncer.run();
      phone.t = tablet.t + 60_000;
      phone.tasks.find((t) => t.id === shared.id)!.minutes = 25;
      await phone.syncer.run();

      await phone.syncer.join(tabletCode);
      await tablet.syncer.run();
      for (const p of [phone, tablet]) expect(p.tasks.find((t) => t.id === shared.id)).toMatchObject({ title: 'New title', minutes: 25 });
    });

    it('does not carry a delete into the other backup', async () => {
      const { phone, tablet, tabletCode } = await twoBackups();
      const shared = { ...task('In both'), id: newId() };
      tablet.tasks.push({ ...shared });
      phone.tasks.push({ ...shared });
      await tablet.syncer.run();
      await phone.syncer.run();
      phone.t += 60_000;
      phone.tasks = phone.tasks.filter((t) => t.id !== shared.id);
      await phone.syncer.run();
      await phone.syncer.join(tabletCode);
      await tablet.syncer.run();
      expect(tablet.titles()).toEqual(['In both', ...everything]);
      expect(phone.titles()).toEqual(['In both', ...everything]);
    });

    it('changes nothing when the connection drops, and works the next time', async () => {
      const { server, phone, phoneCode, tabletCode } = await twoBackups();
      const sync = server.sync.bind(server);
      const old = [...server.spaces.keys()][0]!;
      for (const fails of [() => true, (r: SyncRequest) => r.space !== old]) {
        server.sync = async (req, pro) => {
          if (fails(req)) throw Object.assign(new Error('offline'), { kind: 'offline' });
          return sync(req, pro);
        };
        await expect(phone.syncer.join(tabletCode)).rejects.toMatchObject({ kind: 'offline' });
        expect(phone.syncer.on).toBe(true);
        expect(phone.syncer.status.busy).toBe(false);
        expect(await phone.syncer.code()).toBe(phoneCode);
      }
      server.sync = sync;
      phone.tasks.push(task('Email Sam'));
      await phone.syncer.run();
      expect(phone.syncer.status.problem).toBeNull();
      const other = new Phone(server);
      await other.syncer.join(phoneCode);
      expect(other.titles()).toEqual(['Email Sam', 'Laundry', 'Taxes']);
      expect(await phone.syncer.join(tabletCode)).toBe(1);
    });

    it('keeps its own backup when the other one was deleted', async () => {
      const { phone, tablet, phoneCode, tabletCode } = await twoBackups();
      await tablet.syncer.disable(true);
      await expect(phone.syncer.join(tabletCode)).rejects.toMatchObject({ code: 'not_found' });
      expect(await phone.syncer.code()).toBe(phoneCode);
      await phone.syncer.run();
      expect(phone.syncer.status.problem).toBeNull();
    });

    it('goes on with its tasks when its own backup was deleted', async () => {
      const { phone, tablet, server, phoneCode, tabletCode } = await twoBackups();
      const other = new Phone(server);
      await other.syncer.join(phoneCode);
      await other.syncer.disable(true);
      expect(await phone.syncer.join(tabletCode)).toBe(1);
      await tablet.syncer.run();
      expect(tablet.titles()).toEqual(everything);
    });

    it('starts afresh with its own backup if the app closed halfway', async () => {
      const { server, phone, tablet, phoneCode, tabletCode } = await twoBackups();
      const secret = await phone.secrets.get('backup');
      await phone.syncer.join(tabletCode);
      // The other backup's state was written, but not yet its secret.
      await phone.secrets.set('backup', secret!);
      const restarted = new Phone(server);
      restarted.t = phone.t;
      Object.assign(restarted, { tasks: phone.tasks, state: phone.state });
      restarted.secrets.data.set('backup', secret!);
      await restarted.syncer.init();
      restarted.tasks.push(task('Email Sam'));
      await restarted.syncer.run();
      expect(await restarted.syncer.code()).toBe(phoneCode);
      const other = new Phone(server);
      await other.syncer.join(phoneCode);
      expect(other.titles()).toEqual(['Email Sam', ...everything]);
      await tablet.syncer.run();
      expect(tablet.titles()).toEqual(everything);
    });
  });

  it('safety net: if most tasks vanish at once, they are restored, not deleted everywhere', async () => {
    const server = new FakeServer();
    const phone = new Phone(server);
    phone.tasks = Array.from({ length: 14 }, (_, i) => task(`T${i}`));
    const code = await phone.syncer.enable();
    phone.tasks = phone.tasks.slice(0, 2); // storage damaged
    await phone.syncer.run();
    expect(phone.tasks).toHaveLength(14);
    expect(phone.syncer.status.rescued).toBe(12);
    const other = new Phone(server);
    await other.syncer.join(code);
    expect(other.tasks).toHaveLength(14);
    // Deleting a few on purpose still works.
    phone.tasks = phone.tasks.slice(3);
    await phone.syncer.run();
    await other.syncer.run();
    expect(other.tasks).toHaveLength(11);
  });

  it('a damaged field from the server is ignored, not trusted', async () => {
    const server = new FakeServer();
    const phone = new Phone(server);
    phone.tasks = [task('Real')];
    const code = await phone.syncer.enable();
    const sp = [...server.spaces.values()][0]!;
    const row = [...sp.rows.values()][0]!;
    row.fields.title = { v: 'e1.AAAA' + 'B'.repeat(60), h: '9999999999998-0000-evil1' };
    row.seq = ++sp.seq;
    const tablet = new Phone(server);
    await tablet.syncer.join(code);
    expect(tablet.titles()).toEqual([]);
    expect(phone.titles()).toEqual(['Real']);
  });
});
