import { invalidate } from '@react-three/fiber';
import { useEffect } from 'react';
import { create } from 'zustand';

const useRunning = create<{ count: number }>(() => ({ count: 0 }));

/**
 * Keeps map views drawing while `active`, for pictures that change with time alone. Everything else draws on
 * demand: r3f requests a frame for changed elements, code that mutates three.js objects or shared uniforms
 * calls r3f's `invalidate()` itself.
 */
export function useAnimation(active: boolean): void {
  useEffect(() => {
    const share = active ? 1 : 0;
    useRunning.setState((s) => ({ count: s.count + share }));
    return () => useRunning.setState((s) => ({ count: s.count - share }));
  }, [active]);
}

// Display frames arrive a little early or late; without slack 30 fps on a
// 60 Hz screen would often skip to every third frame.
const FRAME_SLACK_MS = 4;

/**
 * Requests frames while a `useAnimation` runs, at most `fps` a second (null: every display frame). One loop
 * serves all animations, as several out of step would add up to more frames than the limit.
 */
export function AnimationFrames({ fps }: { fps: number | null }): null {
  const running = useRunning((s) => s.count > 0);
  useEffect(() => {
    const intervalMs = fps === null ? 0 : 1000 / fps - FRAME_SLACK_MS;
    let last = -Infinity;
    let handle = 0;
    const tick = (time: number) => {
      if (time - last >= intervalMs) {
        last = time;
        invalidate();
      }
      handle = requestAnimationFrame(tick);
    };
    if (running) handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [running, fps]);
  return null;
}
