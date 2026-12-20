import {createRoot} from 'react-dom/client';
import {PackagerApp} from '../packages/ui/src';
import {tauriTemplates} from './tauri-template';
import {embeddedRuntime} from './embedded-runtime';

const manifest = JSON.parse(document.getElementById('standalone-runtime-manifest')!.textContent!);
const runtime = embeddedRuntime(manifest, () => document.getElementById('standalone-runtime-bytes')!.textContent!);
createRoot(document.getElementById('root')!).render(<PackagerApp runtime={runtime} nativeBuilder={false} {...tauriTemplates} />);
