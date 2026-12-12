import {PackagerError} from './errors';
import {sha256, utf8} from './bytes';
import type {CompiledProgramReceipt, JsonObject, RuntimeManifest} from './types';

const fail = (message: string): never => {throw new PackagerError('INVALID_COMPILED_PROGRAM', message);};
const record = (value: unknown): value is JsonObject => !!value && typeof value === 'object' && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

/** Keep vendor metadata while using only the VM's graph-free normalized targets. */
export function preserveCompiledMetadata(source: JsonObject | null, release: JsonObject): JsonObject {
  // SB1/SB2 scripts live in other fields; do not merge those old graphs back into SB3.
  if (!Array.isArray(source?.targets)) return release;
  const targets = (original: JsonObject[], rows: JsonObject[]) => rows.map(row => {
    const matches = original.filter(target => row.id && target.id ? target.id === row.id : target.name === row.name && target.isStage === row.isStage);
    return {...(matches.length === 1 ? matches[0] : {}), ...row};
  });
  const merged: JsonObject = {...source, ...release, targets:targets(source.targets, release.targets)};
  if (Array.isArray(release.scenes)) merged.scenes = release.scenes.map((scene: JsonObject) => {
    const previous = Array.isArray(source.scenes) ? source.scenes.find((item: JsonObject) => item.id === scene.id) : undefined;
    const {targets: previousTargets, ...metadata} = previous || {};
    return {...metadata,...scene,...(Array.isArray(scene.targets) ? {targets:targets(previousTargets || [],scene.targets)} : {})};
  });
  for (const key of ['meta','gandi']) if (record(source[key]) && record(release[key])) merged[key] = {...source[key],...release[key]};
  return merged;
}

/** Canonical JSON is a format contract, not JavaScript source evaluation. */
export function canonicalCompiledProgram(value: unknown): string {
  let nodes = 0, characters = 0;
  const visit = (item: unknown, depth: number): string => {
    if (++nodes > 1000000 || depth > 64) fail('Compiled program structure exceeds its limits.');
    if (item === null || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))) return JSON.stringify(item);
    if (typeof item === 'string') {
      const text = JSON.stringify(item);characters += text.length;
      if (characters > 64 * 1024 * 1024) fail('Compiled program exceeds 64 MiB.');
      return text;
    }
    if (Array.isArray(item)) {
      if (item.length > 1000000) fail('Compiled program structure exceeds its limits.');
      return '[' + Array.from(item, entry => visit(entry, depth + 1)).join(',') + ']';
    }
    if (record(item)) return '{' + Object.keys(item).sort().map(key => visit(key, depth + 1) + ':' + visit(item[key], depth + 1)).join(',') + '}';
    return fail('Compiled program must contain only JSON values.');
  };
  return visit(value, 0);
}

/** Bind an imported release to exactly the program placed in this package. */
export async function compiledProgramReceipt(json: JsonObject | null, manifest: RuntimeManifest): Promise<CompiledProgramReceipt | undefined> {
  if (!json || !Object.hasOwn(json, 'gandiCompiledProgram')) return;
  if (!manifest.capabilities.includes('precompiled') || !manifest.compiledRelease) {
    throw new PackagerError('RUNTIME_CAPABILITY', 'This runtime cannot load compiled releases. Use the original project or a verified compiled-release runtime.');
  }
  const program = json.gandiCompiledProgram;
  const canonical = canonicalCompiledProgram(program);
  if (!record(program) || typeof program.abi !== 'string' || typeof program.vmRevision !== 'string') fail('Compiled program identity is missing.');
  const expected = manifest.compiledRelease;
  if (program.abi !== expected.abi) throw new PackagerError('COMPILED_ABI_MISMATCH', 'This compiled release uses another program ABI. Recompile its original project with this runtime.');
  if (program.vmRevision !== expected.vmRevision) throw new PackagerError('COMPILED_VM_MISMATCH', 'This compiled release was made for another executable build. Recompile its original project with this runtime.');
  const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
  if (!Array.isArray(program.targets) || !strings(program.extensions) || !strings(program.numericVariables) ||
      !record(program.compilerOptions) || program.compilerOptions.enabled !== true) fail('Compiled program tables are invalid.');
  // Gandi stores entry-scene targets at the root and only its id/name in scenes.
  if (!Array.isArray(json.targets) || (json.scenes !== undefined && (!Array.isArray(json.scenes) || !json.scenes.every((scene: unknown) => record(scene) && (scene.targets === undefined || Array.isArray(scene.targets)))))) fail('Compiled project target tables are invalid.');
  const targets = [...(json.targets || []), ...(json.scenes || []).flatMap((scene: JsonObject) => scene.targets || [])];
  if (targets.length !== program.targets.length) fail('Compiled target count does not match the project.');
  const known = new Map<string, JsonObject>();
  for (const target of targets) {
    if (!record(target) || typeof target.id !== 'string' || !target.id || known.has(target.id)) fail('Compiled targets need unique IDs.');
    if (!record(target.blocks) || Object.keys(target.blocks).length || !record(target.comments) || Object.keys(target.comments).length) fail('A compiled release must omit its block graphs and comments.');
    known.set(target.id, target);
  }
  for (const target of program.targets) {
    if (!record(target) || typeof target.id !== 'string' || typeof target.name !== 'string' || typeof target.isStage !== 'boolean' || !Array.isArray(target.scripts)) fail('Invalid compiled target.');
    const original = known.get(target.id);
    if (!original || target.name !== original.name || target.isStage !== original.isStage) fail('Compiled target identity does not match the project.');
    known.delete(target.id);
    const ids = new Set<string>();
    for (const script of target.scripts) {
      if (!record(script) || typeof script.id !== 'string' || ids.has(script.id) || typeof script.opcode !== 'string' ||
          typeof script.startingFunction !== 'string' || !record(script.procedures) ||
          !Object.values(script.procedures).every(value => typeof value === 'string') || !record(script.fields) ||
          (script.inputs !== undefined && !record(script.inputs)) || !Array.isArray(script.broadcastParams) ||
          !script.broadcastParams.every((value: unknown) => value === null || typeof value === 'string') || typeof script.executableHat !== 'boolean') fail('Invalid compiled script.');
      ids.add(script.id);
    }
  }
  return {abi: program.abi, vmRevision: program.vmRevision, digest: await sha256(utf8.encode(canonical))};
}
