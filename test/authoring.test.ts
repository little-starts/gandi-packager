import {expect, it, vi} from 'vitest';
import {defaultPlayerOptions, maximumSettingsBytes, parsePackagerSettings, serializePackagerSettings, type PackagerSettings} from '../packages/core/src';
import {readAuthoringSettings, writeAuthoringSettings, type AuthoringExtension} from '../packages/ui/src/authoring';

const settings = (): PackagerSettings => ({player: {...defaultPlayerOptions, title: 'Authoring'}, target: 'html', desktop: {}});
function extension(): AuthoringExtension {
  return {createState: () => ({label: 'default'}),
    readSettings(text, constraints) {
      const value = JSON.parse(text);
      if (value.format !== 'authored-shell' || typeof value.label !== 'string') throw Error('Invalid shell data');
      return {settings: parsePackagerSettings(JSON.stringify(value.settings), constraints), state: {label: value.label}};
    },
    writeSettings(value, state, constraints) {
      return JSON.stringify({format: 'authored-shell', settings: JSON.parse(serializePackagerSettings(value, constraints)), label: (state as {label: string}).label});
    }
  };
}
it('keeps the ordinary settings format unchanged when no trusted shell is installed', () => {
  const input = settings(), text = writeAuthoringSettings(input, undefined, {});
  expect(text).toBe(serializePackagerSettings(input));
  expect(readAuthoringSettings(text, {})).toEqual({settings: parsePackagerSettings(text), state: undefined});
  expect(() => readAuthoringSettings('{"format":"authored-shell"}', {})).toThrow();
});
it('round-trips shell data independently of shared options and installed runtime constraints', () => {
  const shell = extension(), input = settings(), state = {label: '<input> is inert data'};
  const text = writeAuthoringSettings(input, state, {}, shell);
  expect(readAuthoringSettings(text, {}, shell)).toEqual({settings: parsePackagerSettings(serializePackagerSettings(input)), state});
  expect(() => readAuthoringSettings(text, {targets: ['zip']}, shell)).toThrow('unavailable');
  expect(() => readAuthoringSettings(text, {player: {compiler: [true]}}, shell)).toThrow('compiler');
  expect(input.player.title).toBe('Authoring'); expect(state.label).toBe('<input> is inert data');
});
it('validates shared options even if an extension reader bypasses their parser', () => {
  const shell = extension(); shell.readSettings = () => ({settings: {...settings(), target: 'uninstalled'}, state: {}});
  expect(() => readAuthoringSettings('{}', {}, shell)).toThrow('unavailable');
  const writer = vi.fn(); shell.writeSettings = writer;
  expect(() => writeAuthoringSettings({...settings(), player: {...defaultPlayerOptions, framerate: -1}}, {}, {}, shell)).toThrow();
  expect(writer).not.toHaveBeenCalled();
});
it('enforces the whole-file UTF-8 limit before reading and after serializing shell data', () => {
  const shell = extension(), reader = vi.fn(); shell.readSettings = reader;
  expect(() => readAuthoringSettings('界'.repeat(maximumSettingsBytes / 3 + 1), {}, shell)).toThrow('6 MiB');
  expect(reader).not.toHaveBeenCalled(); shell.writeSettings = () => '界'.repeat(maximumSettingsBytes / 3 + 1);
  expect(() => writeAuthoringSettings(settings(), {}, {}, shell)).toThrow('6 MiB');
});
