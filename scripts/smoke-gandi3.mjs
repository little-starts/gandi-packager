import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {zipSync, unzipSync} from 'fflate';
import {createPackager} from '../packages/core/dist/index.js';

const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="#244c72"/><path d="M160 230 L240 90 L320 230 Z" fill="#fbc05e"/></svg>');
const assetId = createHash('md5').update(svg).digest('hex');
const block = (opcode, next, parent, inputs = {}, fields = {}, topLevel = false) => ({opcode, next, parent, inputs, fields, shadow: false, topLevel, ...(topLevel ? {x: 0, y: 0} : {})});
const project = {targets: [{isStage: true, name: 'Stage', variables: {ticks: ['ticks', 0], answer: ['reply', '']}, lists: {}, broadcasts: {},
  blocks: {
    flag: block('event_whenflagclicked', 'ask', null, {}, {}, true),
    ask: block('sensing_askandwait', 'reply', 'flag', {QUESTION: [1, [10, 'What is your name?']]}),
    reply: block('data_setvariableto', 'loop', 'ask', {VALUE: [2, 'answer']}, {VARIABLE: ['reply', 'answer']}),
    answer: block('sensing_answer', null, 'reply'),
    loop: block('control_forever', null, 'reply', {SUBSTACK: [2, 'change']}),
    change: block('data_changevariableby', 'wait', 'loop', {VALUE: [1, [4, '1']]}, {VARIABLE: ['ticks', 'ticks']}),
    wait: block('control_wait', null, 'change', {DURATION: [1, [4, '0.05']]})
  }, comments: {}, currentCostume: 0, costumes: [{assetId, md5ext: `${assetId}.svg`, dataFormat: 'svg', name: 'triangle', bitmapResolution: 1, rotationCenterX: 240, rotationCenterY: 180}], sounds: [], volume: 100, layerOrder: 0, tempo: 60, videoState: 'off', videoTransparency: 50, textToSpeechLanguage: null}],
  monitors: [{id: 'ticks', mode: 'default', opcode: 'data_variable', params: {VARIABLE: 'ticks'}, spriteName: null, value: 0, x: 10, y: 10, visible: true}],
  extensions: [], meta: {semver: '3.0.0', vm: '0.2.0'}};
const fixture = zipSync({'project.json': new TextEncoder().encode(JSON.stringify(project)), [`${assetId}.svg`]: svg});
mkdirSync('.local/smoke/site', {recursive: true});
writeFileSync('.local/smoke/scratch.sb3', fixture);
const manifest = JSON.parse(readFileSync('public/runtimes/gandi3/manifest.json', 'utf8'));
const lock = JSON.parse(readFileSync('packages/gandi-runtime/runtime.lock.json', 'utf8'));
assert.equal(manifest.distribution, 'review-required');
assert.equal(manifest.source.commit, lock.commit);
const local = JSON.parse(readFileSync('runtime.local.json', 'utf8'));
for (const {component, path: filename} of lock.notices) {
  const notice = readFileSync(path.join(local.snapshot, filename), 'utf8').trimEnd();
  assert.ok(notice && manifest.notices.includes(`${component} (${filename}):\n\n${notice}`), filename);
}
const fxNotices = readFileSync('packages/gandi-runtime/third-party/gandi-fx/NOTICES.txt', 'utf8').trimEnd();
assert.ok(manifest.notices.includes(fxNotices), 'Known pinned FX notices');
const runtime = {manifest, files: manifest.files.map(file => ({...file, data: new Uint8Array(readFileSync(`public/runtimes/gandi3/${file.path}`))}))};
const packager = createPackager({runtimes: [{id: 'gandi3', load: async () => runtime}]});
const inspected = await packager.inspect(fixture);
const prepared = await packager.prepare(inspected, {runtime: 'gandi3', player: {title: 'Scratch project on Gandi 3', compiler: false}});
for (const target of ['html', 'zip']) {
  const output = await packager.export(prepared, target);
  writeFileSync(`.local/smoke/project.${target}`, output.data);
  if (target === 'zip') {
    const entries = unzipSync(output.data);
    assert.ok(new TextDecoder().decode(entries['THIRD_PARTY_NOTICES.txt']).includes(manifest.notices));
    for (const [name, data] of Object.entries(entries)) {
      const destination = path.join('.local/smoke/site', name);
      mkdirSync(path.dirname(destination), {recursive: true});
      writeFileSync(destination, data);
    }
  }
}
console.log('Scratch-format fixture and Gandi 3 HTML/ZIP written to .local/smoke');
