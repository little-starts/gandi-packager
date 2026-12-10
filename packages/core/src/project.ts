import {PackagerError, checkAbort} from './errors';
import {projectTask, abortable} from './project-task';
import type {InspectedProject, ProjectInput, ProjectSource, TaskContext} from './types';
export {analyzeProject} from './project-data';

export async function inspect(input: ProjectInput | ProjectSource, context: TaskContext = {}): Promise<InspectedProject> {
  checkAbort(context.signal);
  context.onProgress?.({phase: 'read', completed: 0, total: 1});
  const data = 'read' in input ? await abortable(input.read(context.signal), context.signal) : input;
  checkAbort(context.signal);
  return projectTask<InspectedProject>('inspect', data, context);
}

export function projectArchive(project: InspectedProject, context: TaskContext = {}): Promise<Uint8Array> {
  return projectTask<Uint8Array>('project-archive', project, context);
}

export function fromURL(url: string): ProjectSource {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new PackagerError('INVALID_URL', 'Only HTTP(S) project URLs are accepted.');
  return {name: parsed.pathname.split('/').pop() || 'project', async read(signal) {
    const response = await fetch(parsed, {signal});
    if (!response.ok) throw new PackagerError('DOWNLOAD_FAILED', `Project download returned HTTP ${response.status}.`);
    return new Uint8Array(await response.arrayBuffer());
  }};
}
