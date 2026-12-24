/**
 * SRT parsing and cue lookup — pure functions, no DOM, lookup and formatting come from `@zodal/media/cues`.
 *
 * Reusable outside this app: `parseSrt(text)` turns the text of a SubRip file into
 * sorted cues (times in milliseconds), `cueIndexAt(cues, t)` finds the cue showing
 * at time `t`, and `formatTime(ms)` renders a position as `H:MM:SS`.
 *
 * The parser is lenient in the ways real-world .srt files need: a UTF-8 BOM, CRLF
 * or CR line endings, missing or wrong cue numbers, `.` instead of `,` before the
 * milliseconds, 1-digit hours, trailing position hints after the end time
 * (`X1:... Y1:...`), blank-line runs, and a missing blank line between two cues
 * (a timing line always starts a cue). Text without a valid timing line is left out
 * and counted in `skipped` rather than failing the whole file; a number on its own or a
 * `WEBVTT` header is left out without counting, since nothing anybody says is lost with it.
 */

import { cueAt, formatTime as formatSeconds } from '@zodal/media/cues';

const MS_PER_S = 1000;

export interface Cue {
  /** Position in the sorted cue list (0-based). */
  index: number;
  /** Start time, in milliseconds. */
  start: number;
  /** End time, in milliseconds. */
  end: number;
  /** Cue text, lines joined with `\n`, inline tags left as they are. */
  text: string;
}

export interface ParseResult {
  cues: Cue[];
  /** Number of blocks of text left out for want of a valid timing line. */
  skipped: number;
}

const TIMESTAMP = String.raw`(\d{1,3}):(\d{1,2}):(\d{1,2})[,.](\d{1,3})`;
const TIMING_LINE = new RegExp(`^\\s*${TIMESTAMP}\\s*-->\\s*${TIMESTAMP}`);
const CUE_NUMBER = /^\s*\d+\s*$/;
/** Blocks without a time in which nothing is said: a cue number cut off from its cue, a WebVTT header. */
const NOTHING_SAID = /^\s*(\d+|WEBVTT\b.*)\s*$/;

function toMs(h: string, m: string, s: string, frac: string): number {
  // "5" after the comma means 500 ms, not 5 ms.
  const ms = Number(frac.padEnd(3, '0'));
  return ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + ms;
}

/** Parse the text of an .srt file into cues sorted by start time. */
export function parseSrt(text: string): ParseResult {
  const normalized = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n\s*\n/);
  const raw: Omit<Cue, 'index'>[] = [];
  let skipped = 0;

  for (const block of blocks) {
    const lines = block.trim().split('\n');
    if (lines[0] === '') continue;
    const timings = lines.flatMap((line, at) => (TIMING_LINE.test(line) ? [at] : []));
    // One line above the first timing is its number, right or wrong; more is text without a time.
    if (timings.length === 0 ? lines.length > 1 || !NOTHING_SAID.test(lines[0]) : timings[0] > 1) skipped += 1;
    // Whether the block numbers its cues: said by its first one, and until a cue comes without a number.
    let numbered = timings[0] > 0 && CUE_NUMBER.test(lines[timings[0] - 1]);
    timings.forEach((at, i) => {
      const m = TIMING_LINE.exec(lines[at])!;
      const start = toMs(m[1], m[2], m[3], m[4]);
      const end = toMs(m[5], m[6], m[7], m[8]);
      const next = timings[i + 1] ?? lines.length;
      // A number right above the next timing is that cue's, where the cues are numbered;
      // in a file without cue numbers it is something somebody says.
      numbered &&= i + 1 < timings.length && next - 1 > at && CUE_NUMBER.test(lines[next - 1]);
      const cueText = lines
        .slice(at + 1, numbered ? next - 1 : next)
        .join('\n')
        .trim();
      raw.push({ start, end: Math.max(end, start), text: cueText });
    });
  }

  raw.sort((a, b) => a.start - b.start || a.end - b.end);
  return { cues: raw.map((c, index) => ({ ...c, index })), skipped };
}

/**
 * Index of the cue on screen at time `t` (ms), or -1 when none is.
 *
 * When cues overlap, the latest-starting one that still covers `t` wins. The binary
 * search is `@zodal/media`'s `cueAt` (cheap on every animation frame); the short
 * look-back below is srtplay's own, for an earlier, longer cue that outlives a later one.
 */
export function cueIndexAt(cues: readonly Cue[], t: number): number {
  const i = lastStartingAtOrBefore(cues, t);
  for (let j = i; j >= 0 && j > i - OVERLAP_LOOKBACK; j--) {
    if (cues[j].end > t) return j;
  }
  return -1;
}

/** How many earlier cues `cueIndexAt` checks when the latest-starting one has ended. */
const OVERLAP_LOOKBACK = 8;

/**
 * Index of the last cue whose start is <= `t` (ms), or -1.
 *
 * `cueAt` is unit-agnostic apart from its seconds-sized default tolerance, so the
 * tolerance is switched off: the times here are exact milliseconds.
 */
export function lastStartingAtOrBefore(cues: readonly Cue[], t: number): number {
  return cueAt(cues, t, { epsilonS: 0 });
}

/** Total length of a cue list: the latest end time (ms). */
export function durationOf(cues: readonly Cue[]): number {
  return cues.reduce((max, c) => Math.max(max, c.end), 0);
}

/** Render milliseconds as `H:MM:SS` (or `M:SS` under an hour). */
export function formatTime(ms: number): string {
  return formatSeconds(ms / MS_PER_S);
}

export interface Segment {
  text: string;
  italic: boolean;
  bold: boolean;
  underline: boolean;
}

/**
 * Split cue text into styled runs, honouring `<i> <b> <u>` (the tags SRT players
 * support) and dropping everything else (`<font>`, `{\\an8}` positioning codes).
 * Returns data, not markup, so a UI can render it without `innerHTML`.
 */
export function toSegments(text: string): Segment[] {
  const clean = text.replace(/\{\\[^}]*\}/g, '');
  const style = { i: 0, b: 0, u: 0 };
  const out: Segment[] = [];
  for (const part of clean.split(/(<\/?[a-zA-Z][^>]*>)/)) {
    const tag = /^<(\/?)([ibu])\b[^>]*>$/i.exec(part);
    if (tag) {
      const key = tag[2].toLowerCase() as 'i' | 'b' | 'u';
      style[key] = Math.max(0, style[key] + (tag[1] ? -1 : 1));
      continue;
    }
    if (part === '' || /^<\/?[a-zA-Z][^>]*>$/.test(part)) continue;
    out.push({ text: part, italic: style.i > 0, bold: style.b > 0, underline: style.u > 0 });
  }
  return out;
}
