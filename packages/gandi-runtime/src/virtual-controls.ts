import {validateVirtualControls, validateVirtualLayout, type VirtualControlsSettings} from '@gandi-packager/core/runtime-helpers';
import type {VirtualControlsState} from '@gandi-packager/player';

/** Only the fixed VM's data/event contracts are used; no legacy GUI bundle is evaluated. */
export function observeVirtualControls(vm: any, settings: VirtualControlsSettings | undefined, receive: (state: VirtualControlsState) => void): () => void {
  const config = validateVirtualControls(settings);
  let visible = true;
  let previous = '';
  const publish = (state: VirtualControlsState) => {
    const fingerprint = JSON.stringify(state);
    if (fingerprint === previous) return;
    previous = fingerprint; receive(state);
  };
  const update = () => {
    try {
      const controls = config.source === 'off' ? [] : config.source === 'custom' ? config.controls :
        validateVirtualLayout(vm.runtime.gandi.configs?.virtualControl?.configData ?? [], {stripRemoteImages: true});
      publish({controls, visible: visible && controls.length > 0});
    } catch (error) {publish({controls: [], visible: false, error: String((error as Error).message)});}
  };
  const visibility = (value: boolean) => {visible = !!value; update();};
  vm.on('GANDI_CONFIGS_UPDATE', update);
  vm.on('PROJECT_LOADED', update);
  vm.on('MOBILE_BUTTONS_VISIBLE_CHANGED', visibility);
  update();
  return () => {
    vm.off('GANDI_CONFIGS_UPDATE', update); vm.off('PROJECT_LOADED', update); vm.off('MOBILE_BUTTONS_VISIBLE_CHANGED', visibility);
  };
}
