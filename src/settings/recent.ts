/**
 * Recent files: the last subtitle files opened, with where playback stopped, so one tap reopens
 * a file at that point (a file picked from disk cannot be reopened by name, so its text is kept;
 * .srt files are small). The seam is two zodal `DataProvider`s, like settings: this browser's
 * localStorage by default.
 *
 * Where playback stopped is kept apart from the texts: it is written every few seconds, and
 * writing one entry of localStorage writes the whole of it. A record from before that split
 * still holds its position; it is read until the file is opened again or played, and again if a
 * page of the older version writes one later.
 */
import type { DataProvider } from '@zodal/store';
import { createLocalStorageProvider } from '@zodal/store-localstorage';

export const RECENT_KEY = 'srtplay:recent';
export const PLACES_KEY = 'srtplay:recent-places';
export const RECENT_MAX = 10;

/** Where playback of a file stopped. */
export interface Place {
  /** The file name. */
  id: string;
  /** Timeline position (ms) where playback stopped. */
  position: number;
  /** Played to the end once. */
  done: boolean;
  at: number;
}

/** A file as stored: its text, and in records from before the split, its place too. */
export interface StoredFile extends Pick<Place, 'id' | 'at'>, Partial<Pick<Place, 'position' | 'done'>> {
  text: string;
}

export interface RecentFile extends Place {
  /** The file name (its id: the same name again is the same file). */
  id: string;
  text: string;
}

/** Writes a record, whether or not there is one; says whether it is stored. */
async function put<T extends { id: string }>(provider: DataProvider<T>, rec: T): Promise<boolean> {
  try {
    if (provider.upsert) await provider.upsert(rec);
    else await provider.update(rec.id, rec).catch(() => provider.create(rec));
    return true;
  } catch {
    return false; // storage full or blocked
  }
}

export function recentStore(
  files: DataProvider<StoredFile> = createLocalStorageProvider<StoredFile>({ storageKey: RECENT_KEY }),
  places: DataProvider<Place> = createLocalStorageProvider<Place>({ storageKey: PLACES_KEY }),
) {
  /** Files whose text on screen is not the one stored under their name (not yet, or there was no room). */
  const unstored = new Set<string>();
  /** The files with their places, the last used first. */
  const all = async (): Promise<RecentFile[]> => {
    try {
      const [{ data: kept }, { data: at }] = await Promise.all([files.getList({}), places.getList({})]);
      const placeOf = new Map(at.map((p) => [p.id, p]));
      return kept
        .map((f) => {
          const place = placeOf.get(f.id);
          const { position = 0, done = false } = place && (f.position === undefined || place.at >= f.at) ? place : f;
          return { id: f.id, text: f.text, position, done, at: Math.max(f.at, place?.at ?? 0) };
        })
        .sort((a, b) => b.at - a.at);
    } catch {
      return []; // blocked storage: nothing recent, the player still works
    }
  };
  return {
    all,
    /** A file was opened: it goes to the top, keeping where it stopped before; the list keeps RECENT_MAX. */
    async opened(name: string, text: string): Promise<RecentFile> {
      unstored.add(name);
      const list = await all();
      const was = list.find((r) => r.id === name && r.text === text);
      const place: Place = { id: name, position: was?.position ?? 0, done: was?.done ?? false, at: Date.now() };
      // The place goes with the text: when a new text was not stored, the old one keeps its own.
      if (await put(files, { id: name, text, at: place.at })) {
        // No room for the place on its own: it goes back in the record it came from.
        if (!(await put(places, place))) await put(files, { ...place, text });
        unstored.delete(name);
      }
      for (const old of list.filter((r) => r.id !== name).slice(RECENT_MAX - 1)) {
        await files.delete(old.id).catch(() => undefined);
        await places.delete(old.id).catch(() => undefined);
      }
      return { ...place, text };
    },
    /** Where playback is now (and whether it reached the end). */
    async progress(name: string, position: number, atEnd: boolean): Promise<void> {
      if (unstored.has(name)) return; // the place kept is that of another text
      const was = await places.getOne(name).catch(() => null);
      if (!was) return; // `opened` makes the place
      await put(places, { id: name, position: atEnd ? 0 : position, done: was.done || atEnd, at: Date.now() });
    },
  };
}

export const recent = recentStore();
