// @vitest-environment jsdom
/** The screen, driven as a person drives it: what is said about a file, and playing while the bar is dragged. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as player from '../player/store';
import { App } from './App';

const cue = (n: number, from: string, to: string) => `${n}\n00:00:${from},000 --> 00:00:${to},000\nLine ${n}\n\n`;
const SRT = cue(1, '01', '02') + cue(2, '10', '20');

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'setInterval', 'clearInterval', 'Date'] });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(<App />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('the player screen', () => {
  it('says beside the file name how many blocks were left out, and nothing when none was', () => {
    act(() => player.loadSrtText('a.srt', `${SRT}No time here\n\nNor here`));
    expect(host.querySelector('.topbar')!.textContent).toContain('2 blocks without a valid time left out');
    act(() => player.loadSrtText('b.srt', SRT));
    expect(host.querySelector('.topbar')!.textContent).not.toContain('left out');
  });

  it('dragging the bar to its end does not stop playback, and reaching the end does', () => {
    act(() => player.loadSrtText('a.srt', SRT));
    act(() => player.togglePlay());
    const bar = host.querySelector<HTMLElement>('[role=slider]')!;
    // What jsdom has no layout for: the bar's width, and holding on to the pointer.
    bar.getBoundingClientRect = () => ({ left: 0, width: 100 }) as DOMRect;
    bar.setPointerCapture = () => {};
    act(() => void bar.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 100 })));
    act(() => void vi.advanceTimersByTime(1000));
    expect(player.usePlayer.getState().clock.playing).toBe(true);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(player.usePlayer.getState().clock.playing).toBe(false);
  });
});

describe('next subtitle', () => {
  it('leaves the position alone once the last one has started', () => {
    act(() => player.loadSrtText('a.srt', SRT));
    act(() => player.seekTo(15_000));
    act(() => player.jumpCue(1));
    expect(player.currentPosition()).toBe(15_000);
    act(() => player.seekTo(3_000));
    act(() => player.jumpCue(1));
    expect(player.currentPosition()).toBe(10_000);
  });
});
