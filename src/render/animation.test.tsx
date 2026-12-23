// @vitest-environment jsdom
import { invalidate } from '@react-three/fiber';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnimationFrames, useAnimation } from './animation';

vi.mock('@react-three/fiber', () => ({ invalidate: vi.fn() }));

function Weather({ falling }: { falling: boolean }) {
  useAnimation(falling);
  return null;
}

/** Frames requested during `ms` of a screen refreshing about 60 times a second. */
function framesIn(ms: number): number {
  vi.mocked(invalidate).mockClear();
  act(() => vi.advanceTimersByTime(ms));
  return vi.mocked(invalidate).mock.calls.length;
}

describe('AnimationFrames', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('requests frames only while something moves', () => {
    const view = (falling: boolean) => (
      <>
        <AnimationFrames fps={null} />
        <Weather falling={falling} />
      </>
    );
    const { rerender } = render(view(false));
    expect(framesIn(1000)).toBe(0);
    rerender(view(true));
    expect(framesIn(1000)).toBeGreaterThan(55);
    rerender(view(false));
    expect(framesIn(1000)).toBe(0);
  });

  it('keeps several animations together within the frame limit', () => {
    const { rerender } = render(<AnimationFrames fps={15} />);
    rerender(
      <>
        <AnimationFrames fps={15} />
        <Weather falling />
        <Weather falling />
      </>,
    );
    const frames = framesIn(2000);
    expect(frames).toBeGreaterThan(25);
    expect(frames).toBeLessThanOrEqual(32);
  });

  it('goes on until the last animation ends', () => {
    const view = (both: boolean) => (
      <>
        <AnimationFrames fps={30} />
        <Weather falling />
        {both && <Weather falling />}
      </>
    );
    const { rerender } = render(view(true));
    rerender(view(false));
    expect(framesIn(1000)).toBeGreaterThan(25);
  });
});
