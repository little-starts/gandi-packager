/** Canvas-only input leaves monitor lists, questions and other DOM UI scrollable. */
export function bindMouseWheel(canvas: HTMLCanvasElement, input: (device: string, data: Record<string, unknown>) => void) {
  const wheel = (event: WheelEvent) => {
    if (event.defaultPrevented || event.ctrlKey || !Number.isFinite(event.deltaX) || !Number.isFinite(event.deltaY) || (!event.deltaX && !event.deltaY)) return;
    event.preventDefault();
    input('mouseWheel', {deltaX: event.deltaX, deltaY: event.deltaY});
  };
  // React's delegated wheel listener is passive. A local listener can prevent
  // page scrolling while the VM handles the same native deltas as the editor.
  canvas.addEventListener('wheel', wheel, {passive: false});
  return () => canvas.removeEventListener('wheel', wheel);
}
