import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cueIndexAt, durationOf, formatTime, parseSrt, toSegments } from './parse';

const tiny = readFileSync(fileURLToPath(new URL('./fixtures/tiny.srt', import.meta.url)), 'utf8');

describe('parseSrt', () => {
  const { cues, skipped } = parseSrt(tiny);

  it('parses every timed block and skips the rest', () => {
    expect(cues).toHaveLength(5);
    expect(skipped).toBe(1);
  });

  it('sorts by start time and renumbers', () => {
    expect(cues.map(c => c.start)).toEqual([1000, 4000, 5500, 8000, 10500]);
    expect(cues.map(c => c.index)).toEqual([0, 1, 2, 3, 4]);
  });

  it('keeps multi-line text and inline tags', () => {
    expect(cues[1].text).toBe('<i>A second line,</i>\nsplit over two.');
  });

  it('accepts a dot before ms, 1-digit hours, short fractions and position hints', () => {
    expect(cues[4]).toMatchObject({ start: 10500, end: 12000, text: 'Sloppy timing still parses.' });
  });

  it('handles a BOM and CRLF line endings', () => {
    const crlf = '﻿' + tiny.replace(/\n/g, '\r\n');
    expect(parseSrt(crlf).cues).toEqual(cues);
  });

  it('starts a cue at every timing line, with or without a blank line before it', () => {
    const two = parseSrt('1\n00:00:01,000 --> 00:00:02,000\nOne\n2\n00:00:03,000 --> 00:00:04,000\nTwo\nlines\n00:00:05,000 --> 00:00:06,000\nThree');
    expect(two.cues.map(c => [c.start, c.text])).toEqual([[1000, 'One'], [3000, 'Two\nlines'], [5000, 'Three']]);
    expect(two.skipped).toBe(0);
  });

  it('keeps a number that is said, in a file without cue numbers', () => {
    const { cues } = parseSrt('00:00:01,000 --> 00:00:02,000\nThe answer?\n42\n00:00:03,000 --> 00:00:04,000\nYes.');
    expect(cues.map(c => c.text)).toEqual(['The answer?\n42', 'Yes.']);
  });

  it('keeps every number that is said there, a countdown included', () => {
    const at = (n: number) => `00:00:0${n},000 --> 00:00:0${n},900\n`;
    const words = (text: string) => parseSrt(text).cues.map(c => c.text);
    expect(words(`${at(1)}Pick a number\n42\n${at(2)}Another\n7\n${at(3)}Done`)).toEqual(['Pick a number\n42', 'Another\n7', 'Done']);
    expect(words(`${at(1)}3\n${at(2)}2\n${at(3)}1`)).toEqual(['3', '2', '1']);
  });

  it('does not count what says nothing: a number cut off from its cue, a WebVTT header', () => {
    const { cues, skipped } = parseSrt('WEBVTT\n\n1\n\n00:00:01,000 --> 00:00:02,000\nOne\n\n2');
    expect(cues.map(c => c.text)).toEqual(['One']);
    expect(skipped).toBe(0);
  });

  it('keeps the cue that follows text without a time, and counts that text', () => {
    const { cues, skipped } = parseSrt('Some words\nwithout a time\n2\n00:00:03,000 --> 00:00:04,000\nTwo');
    expect(cues.map(c => c.text)).toEqual(['Two']);
    expect(skipped).toBe(1);
  });

  it('returns nothing for empty input', () => {
    expect(parseSrt('')).toEqual({ cues: [], skipped: 0 });
  });
});

describe('cueIndexAt', () => {
  const { cues } = parseSrt(tiny);

  it.each([
    [0, -1],
    [1000, 0],
    [3499, 0],
    [3500, -1], // end is exclusive
    [4500, 1],
    [5600, 2], // overlap: the later-starting cue wins
    [6500, 2],
    [8500, 3],
    [9500, -1],
    [11000, 4],
    [99999, -1],
  ])('at %i ms shows cue %i', (t, expected) => {
    expect(cueIndexAt(cues, t)).toBe(expected);
  });

  it('finds nothing in an empty list', () => {
    expect(cueIndexAt([], 0)).toBe(-1);
  });
});

describe('cueIndexAt with overlap and gaps', () => {
  const cue = (index: number, start: number, end: number) => ({ index, start, end, text: String(index) });
  const cues = [cue(0, 0, 10_000), cue(1, 2_000, 3_000), cue(2, 20_000, 21_000)];

  it('falls back to the longer, earlier cue after a later one ends', () => {
    expect(cueIndexAt(cues, 2_500)).toBe(1);
    expect(cueIndexAt(cues, 5_000)).toBe(0);
  });

  it('is -1 in the gap after the last covering cue, and before the first cue', () => {
    expect(cueIndexAt(cues, 10_000)).toBe(-1);
    expect(cueIndexAt(cues, 15_000)).toBe(-1);
    expect(cueIndexAt(cues, 21_000)).toBe(-1);
    expect(cueIndexAt([cue(0, 500, 900)], 499)).toBe(-1);
  });
});

describe('helpers', () => {
  it('durationOf is the latest end', () => {
    expect(durationOf(parseSrt(tiny).cues)).toBe(12000);
  });

  it('formatTime', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(65_400)).toBe('1:05');
    expect(formatTime(7_384_000)).toBe('2:03:04');
  });

  it('toSegments keeps i/b/u and drops other tags', () => {
    expect(toSegments('{\\an8}<font color="red">a <i>b</i></font>')).toEqual([
      { text: 'a ', italic: false, bold: false, underline: false },
      { text: 'b', italic: true, bold: false, underline: false },
    ]);
  });
});
