import { createInMemoryProvider } from '@zodal/store';
import { describe, expect, it } from 'vitest';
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
});
