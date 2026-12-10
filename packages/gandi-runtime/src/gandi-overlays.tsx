import {useLayoutEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import MonitorLayer from '@gandi-ui/MonitorLayer';
import Question from '@gandi-ui/Question';
import Toasts from '@gandi-ui/Toasts';
import {installQuestionCarrier} from '@/vm/question';
import {bindStageEngine, useStageSize} from './gandi-ui-engine';
import '@gandi-ui/theme.css';
import './gandi-overlays.css';

function StageUI({container}: {container: HTMLElement}) {
  const size = useStageSize();
  const [width, setWidth] = useState(container.clientWidth);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => setWidth(container.clientWidth));
    observer.observe(container);
    return () => observer.disconnect();
  }, [container]);
  return <><MonitorLayer scale={width / size.width} /><Question /><Toasts /></>;
}

export function mountGandiOverlays(container: HTMLElement, vm: any, width: number, height: number) {
  const unbind = bindStageEngine(vm, width, height);
  // Preserve Gandi's original QUESTION carrier, including its extension compatibility.
  installQuestionCarrier(vm);
  container.classList.add('gandi-stage-ui');
  const root = createRoot(container);
  let disposed = false;
  // The player creates drivers inside an effect. Flush outside that React lifecycle,
  // and await this before loading so autoplay cannot race the QUESTION subscription.
  const ready = new Promise<void>(resolve => queueMicrotask(() => {
    if (!disposed) flushSync(() => root.render(<StageUI container={container} />));
    resolve();
  }));
  return {ready, dispose() {
    disposed = true; root.unmount(); unbind(); container.classList.remove('gandi-stage-ui');
  }};
}
