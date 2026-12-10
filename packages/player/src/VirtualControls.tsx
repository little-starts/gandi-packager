import {useEffect, useRef, useState, type PointerEvent} from 'react';
import {virtualKey, type VirtualControl, type VirtualControlsSettings} from '@gandi-packager/core/runtime-helpers';
import type {ControlInput} from './control-input';

export interface VirtualControlsState {controls: VirtualControl[]; visible: boolean; error?: string}
const arrows: Record<string, string> = {'up arrow': '▲', 'down arrow': '▼', 'left arrow': '◀', 'right arrow': '▶'};
export function VirtualControls({state, settings, input, epoch}: {
  state: VirtualControlsState; settings?: VirtualControlsSettings; input: ControlInput; epoch: number;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [touch, setTouch] = useState(false);
  const [pressed, setPressed] = useState<Record<number, {value: string; x: number; y: number}>>({});
  useEffect(() => {
    const query = matchMedia('(any-pointer: coarse)');
    const update = () => setTouch(query.matches || navigator.maxTouchPoints > 0);
    update(); query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const shown = state.visible && (settings?.visibility === 'always' || touch);
  useEffect(() => {
    const element = wrapper.current; if (!element) return;
    const resize = () => {const width = element.getBoundingClientRect().width; setScale(width < 667 ? .8 : width >= 1024 ? 1.5 : 1);};
    resize(); const observer = new ResizeObserver(resize); observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {input.releasePointers(); setPressed({});}, [epoch, input, shown, state.controls]);
  useEffect(() => {
    if (!shown) return;
    const timer = setInterval(() => input.repeat(), 83);
    return () => {clearInterval(timer); input.releasePointers();};
  }, [shown, input]);
  const move = (event: PointerEvent<HTMLElement>, control: VirtualControl) => {
    const rect = event.currentTarget.getBoundingClientRect(), radius = rect.width / 2;
    const x = event.clientX - rect.left - radius, y = event.clientY - rect.top - rect.height / 2;
    input.move(event.pointerId, x, y, radius);
    setPressed(previous => {
      if (!previous[event.pointerId]) return previous;
      const ratio = Math.min(1, radius / Math.max(1, Math.hypot(x, y)));
      return {...previous, [event.pointerId]: {value: control.value, x: x * ratio, y: y * ratio}};
    });
  };
  const down = (event: PointerEvent<HTMLElement>, control: VirtualControl) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    if (control.value.startsWith('joystick-')) {
      if (!input.beginJoystick(event.pointerId, control.value)) return;
    } else input.press(event.pointerId, virtualKey(control.value)!);
    event.currentTarget.setPointerCapture(event.pointerId);
    setPressed(previous => ({...previous, [event.pointerId]: {value: control.value, x: 0, y: 0}}));
    if (control.value.startsWith('joystick-')) move(event, control);
  };
  const up = (event: PointerEvent<HTMLElement>) => {
    event.preventDefault(); event.stopPropagation(); input.release(event.pointerId);
    setPressed(previous => {const next = {...previous}; delete next[event.pointerId]; return next;});
  };
  return <div ref={wrapper} className="bp-virtual-controls" hidden={!shown} data-virtual-controls="independent">
    {state.controls.map((control, index) => {
      const active = Object.values(pressed).find(value => value.value === control.value);
      const joystick = control.value.startsWith('joystick-');
      return <button key={`${index}:${control.value}`} className={`bp-virtual-control${joystick ? ' bp-joystick' : ''}${active ? ' bp-held' : ''}`}
        data-control={control.value} aria-label={control.value} tabIndex={-1} style={{
          [control.slot]: (control.x - control.r) * scale, bottom: (control.y - control.r) * scale,
          width: control.r * 2 * scale, height: control.r * 2 * scale,
          ...(control.image ? {backgroundImage: `url(${control.image})`} : {})
        }} onPointerDown={event => down(event, control)} onPointerMove={event => move(event, control)}
        onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onContextMenu={event => event.preventDefault()}>
        {joystick ? <span className="bp-joystick-knob" style={{transform: `translate(${active?.x || 0}px,${active?.y || 0}px)`}}/> :
          !control.image && <span className="bp-virtual-control-label">{arrows[control.value] || (control.value === 'space' ? '␣' : control.value === 'enter' ? '↵' : control.value.toUpperCase())}</span>}
      </button>;
    })}
  </div>;
}
