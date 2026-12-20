import {createRoot} from 'react-dom/client';
import {PackagerApp} from '../packages/ui/src';
import {tauriTemplates} from './tauri-template';
import {runtimeFromURL} from '../packages/core/src';

const runtime = runtimeFromURL(new URL(import.meta.env.VITE_GANDI3_RUNTIME_URL || './runtimes/gandi3/', document.baseURI).href, 'gandi3');
createRoot(document.getElementById('root')!).render(<PackagerApp runtime={runtime} {...tauriTemplates} />);
