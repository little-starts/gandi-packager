/** End DOM gestures as well as VM input when the host takes over input. */
export function trackPointerGestures(document: Document) {
  const view = document.defaultView!;
  const pointers = new Map<number, {target: Element; capture?: Element; event: PointerEvent}>();
  const down = (event: PointerEvent) => {
    if (event.target instanceof view.Element) pointers.set(event.pointerId, {target: event.target, event});
  };
  const move = (event: PointerEvent) => {
    const pointer = pointers.get(event.pointerId);
    if (pointer) pointer.event = event;
  };
  const captured = (event: PointerEvent) => {
    const pointer = pointers.get(event.pointerId);
    if (pointer && event.target instanceof view.Element) pointer.capture = event.target;
  };
  const ended = (event: PointerEvent) => {pointers.delete(event.pointerId);};
  document.addEventListener('pointerdown', down, true);
  document.addEventListener('pointermove', move, true);
  document.addEventListener('gotpointercapture', captured, true);
  document.addEventListener('pointerup', ended, true);
  document.addEventListener('pointercancel', ended, true);
  const cancel = () => {
    const held = [...pointers.entries()];
    pointers.clear();
    for (const [pointerId, pointer] of held) {
      const {event} = pointer;
      // setPointerCapture takes effect before gotpointercapture is delivered
      // (normally with the next pointer event). The original control captures
      // on an ancestor of the label/handle that received pointerdown, so also
      // inspect that chain when input is interrupted before the first move.
      let target = pointer.capture || pointer.target;
      for (let element: Element | null = pointer.target; element; element = element.parentElement) {
        if (element.hasPointerCapture(pointerId)) {target = element; break;}
      }
      const init: PointerEventInit = {pointerId, pointerType: event.pointerType, isPrimary: event.isPrimary,
        clientX: event.clientX, clientY: event.clientY, button: event.button, buttons: 0};
      // Original components use cancellation to roll back an uncommitted drag.
      target.dispatchEvent(new view.PointerEvent('pointercancel', {...init, bubbles: true}));
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
      // Some components (including the original list resize handle) only remove
      // their window listeners on pointerup. Do not deliver an up to the target:
      // a cancelled drag must not commit its held position or activate a control.
      view.dispatchEvent(new view.PointerEvent('pointerup', init));
    }
  };
  return {
    cancel,
    dispose() {
      cancel();
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('gotpointercapture', captured, true);
      document.removeEventListener('pointerup', ended, true);
      document.removeEventListener('pointercancel', ended, true);
    }
  };
}
