import {expect, it, vi} from 'vitest';
import {bindMouseWheel} from '../packages/player/src/mouse-wheel';

const wheel = (deltaX: number, deltaY: number, ctrlKey = false) =>
  Object.assign(new Event('wheel', {cancelable: true}), {deltaX, deltaY, ctrlKey});

it('delivers both wheel axes to native VM IO, prevents page scrolling and detaches on disposal', () => {
  const canvas = new EventTarget(), send = vi.fn();
  const dispose = bindMouseWheel(canvas as HTMLCanvasElement, send);
  const up = wheel(3, -120); canvas.dispatchEvent(up);
  expect(send).toHaveBeenLastCalledWith('mouseWheel', {deltaX: 3, deltaY: -120});
  expect(up.defaultPrevented).toBe(true);
  canvas.dispatchEvent(wheel(0, 60));
  expect(send).toHaveBeenLastCalledWith('mouseWheel', {deltaX: 0, deltaY: 60});
  dispose(); send.mockClear(); const after = wheel(0, 10); canvas.dispatchEvent(after);
  expect(send).not.toHaveBeenCalled(); expect(after.defaultPrevented).toBe(false);
});

it('leaves other controls, browser zoom, cancelled events and invalid deltas alone', () => {
  const canvas = new EventTarget(), list = new EventTarget(), send = vi.fn();
  const dispose = bindMouseWheel(canvas as HTMLCanvasElement, send);
  const elsewhere = wheel(0, 10); list.dispatchEvent(elsewhere);
  expect(elsewhere.defaultPrevented).toBe(false);
  for (const event of [wheel(0, 10, true), wheel(NaN, 10), wheel(0, Infinity), wheel(0, 0)]) {
    canvas.dispatchEvent(event); expect(event.defaultPrevented).toBe(false);
  }
  const handled = wheel(0, 10); handled.preventDefault(); canvas.dispatchEvent(handled);
  expect(send).not.toHaveBeenCalled(); dispose();
});
