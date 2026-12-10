import {useSyncExternalStore} from 'react';

// The original GUI components expect a singleton engine. Supply only their VM/size
// contract, without instantiating the editor, its storage, or application business services.
export const engine = {
  vm: null as any,
  stageWidth: 480,
  stageHeight: 360
};
let size = {width: 480, height: 360};
const listeners = new Set<() => void>();
export const useStageSize = () => useSyncExternalStore(
  listener => {listeners.add(listener); return () => {listeners.delete(listener);};},
  () => size
);

export function bindStageEngine(vm: any, width: number, height: number): () => void {
  if (engine.vm) throw new Error('Gandi stage UI is already mounted.');
  engine.vm = vm;
  const update = (nextWidth: number, nextHeight: number) => {
    engine.stageWidth = nextWidth;
    engine.stageHeight = nextHeight;
    size = {width: nextWidth, height: nextHeight};
    listeners.forEach(listener => listener());
  };
  update(width, height);
  vm.runtime.on('STAGE_SIZE_CHANGED', update);
  return () => {vm.runtime.off('STAGE_SIZE_CHANGED', update); engine.vm = null;};
}
