import {describe, expect, it} from 'vitest';
import {gameFrameURL} from '../packages/player/src/game-origin';

describe('desktop game origin mapping', () => {
  it('maps each packaged host origin to its own game site', () => {
    expect(gameFrameURL('project://local')).toBe('project://game/game.html');
    expect(gameFrameURL('gandi://localhost')).toBe('gandigame://localhost/game.html');
    expect(gameFrameURL('https://gandi.localhost')).toBe('https://gandigame.localhost/game.html');
    expect(gameFrameURL('https://project.gandipackager.invalid')).toBe('https://gandipackager-game.invalid/game.html');
  });

  it.each(['http://localhost:5173', 'https://example.invalid', 'project://game', ''])('never falls back for %s', origin => {
    expect(gameFrameURL(origin)).toBeNull();
  });
});
