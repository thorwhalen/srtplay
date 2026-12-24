import { createInMemoryProvider } from '@zodal/store';
import { describe, expect, it, vi } from 'vitest';
import { RECENT_MAX, recentStore, type Place, type StoredFile } from './recent';

const providers = (kept: StoredFile[] = []) => [createInMemoryProvider<StoredFile>(kept, { idField: 'id' }), createInMemoryProvider<Place>([], { idField: 'id' })] as const;
const store = () => recentStore(...providers());

describe('recent files', () => {
  it('remembers where a file stopped, and the same file opened again keeps it', async () => {
    const r = store();
    await r.opened('a.srt', 'text a');
    await r.progress('a.srt', 42_000, false);
    const again = await r.opened('a.srt', 'text a');
    expect(again.position).toBe(42_000);
  });
  it('played to the end: done, and the next open starts from the top', async () => {
    const r = store();
    await r.opened('a.srt', 'x');
    await r.progress('a.srt', 99_000, true);
    const [a] = await r.all();
    expect(a).toMatchObject({ done: true, position: 0 });
  });
  it('a different file under the same name starts fresh; the list keeps the newest few', async () => {
    const r = store();
    await r.opened('a.srt', 'one');
    await r.progress('a.srt', 5_000, false);
    expect((await r.opened('a.srt', 'two')).position).toBe(0);
    for (let i = 0; i < RECENT_MAX + 3; i++) await r.opened(`f${i}.srt`, `t${i}`);
    expect((await r.all()).length).toBe(RECENT_MAX);
  });
  it('writes where playback is without writing the texts again', async () => {
    const [files, places] = providers();
    const r = recentStore(files, places);
    await r.opened('a.srt', 'text a');
    const written: string[] = [];
    for (const method of ['upsert', 'update', 'create'] as const) files[method] = async () => (written.push(method), {} as never);
    await r.progress('a.srt', 7_000, false);
    expect(written).toEqual([]);
    expect((await r.all())[0]).toMatchObject({ text: 'text a', position: 7_000 });
  });
  it('reads a record from before places were kept apart, and splits it when the file is opened', async () => {
    const old = { id: 'a.srt', text: 'text a', position: 42_000, done: true, at: 1 };
    const [files, places] = providers([old]);
    const r = recentStore(files, places);
    expect(await r.all()).toEqual([old]);
    expect(await r.opened('a.srt', 'text a')).toMatchObject({ position: 42_000, done: true });
    expect(Object.keys(await files.getOne('a.srt')).sort()).toEqual(['at', 'id', 'text']);
    expect(await places.getOne('a.srt')).toMatchObject({ position: 42_000, done: true });
  });
  it('a new text that could not be stored leaves the old one its place', async () => {
    const [files, places] = providers();
    const r = recentStore(files, places);
    await r.opened('a.srt', 'one');
    await r.progress('a.srt', 5_000, false);
    for (const method of ['upsert', 'update', 'create'] as const) files[method] = async () => Promise.reject(new Error('full'));
    await r.opened('a.srt', 'two');
    expect((await r.all())[0]).toMatchObject({ text: 'one', position: 5_000 });
  });
  it('reads the newer of the two places when a page of the older version has played the file since', async () => {
    const [files, places] = providers();
    const r = recentStore(files, places);
    await r.opened('a.srt', 'text a');
    await r.progress('a.srt', 20_000, false);
    const later = Date.now() + 1000;
    await files.update('a.srt', { position: 70_000, done: false, at: later });
    expect((await r.all())[0]).toMatchObject({ position: 70_000, at: later });
    expect((await r.opened('a.srt', 'text a')).position).toBe(70_000);
  });
  it('keeps the place in the file’s own record when there is no room for it on its own', async () => {
    const [files, places] = providers([{ id: 'a.srt', text: 'text a', position: 42_000, done: false, at: 1 }]);
    for (const method of ['upsert', 'update', 'create'] as const) places[method] = async () => Promise.reject(new Error('full'));
    const r = recentStore(files, places);
    await r.opened('a.srt', 'text a');
    expect((await recentStore(files, places).all())[0]).toMatchObject({ position: 42_000 });
  });
  it('playing a text that could not be stored does not move the place of the stored one', async () => {
    const [files, places] = providers();
    const r = recentStore(files, places);
    await r.opened('a.srt', 'one');
    await r.progress('a.srt', 5_000, false);
    const { upsert, update, create } = files;
    for (const method of ['upsert', 'update', 'create'] as const) files[method] = async () => Promise.reject(new Error('full'));
    await r.opened('a.srt', 'two');
    await r.progress('a.srt', 0, false);
    expect((await r.all())[0]).toMatchObject({ text: 'one', position: 5_000 });
    Object.assign(files, { upsert, update, create });
    await r.opened('a.srt', 'one');
    await r.progress('a.srt', 6_000, false);
    expect((await r.all())[0]).toMatchObject({ text: 'one', position: 6_000 });
  });
  it('playing a file puts it first, leaving the list takes its place away, and done stays done', async () => {
    const [files, places] = providers();
    const r = recentStore(files, places);
    let now = 1000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
    try {
      await r.opened('a.srt', 'a');
      await r.opened('b.srt', 'b');
      await r.progress('a.srt', 9_000, true);
      expect((await r.all()).map((f) => f.id)).toEqual(['a.srt', 'b.srt']);
      await r.progress('a.srt', 3_000, false);
      expect((await r.all())[0]).toMatchObject({ position: 3_000, done: true });
      for (let i = 0; i < RECENT_MAX; i++) await r.opened(`f${i}.srt`, `t${i}`);
      expect((await places.getList({})).data.map((p) => p.id).filter((id) => !id.startsWith('f'))).toEqual([]);
    } finally {
      clock.mockRestore();
    }
  });
});
