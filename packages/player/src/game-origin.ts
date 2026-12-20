/** Fixed host-origin to game-origin mapping. Unknown origins never fall back to srcdoc. */
const gameOrigins: Record<string, string> = {
  'project://local': 'project://game',
  'https://gandi.localhost': 'https://gandigame.localhost',
  'gandi://localhost': 'gandigame://localhost',
  'https://project.gandipackager.invalid': 'https://gandipackager-game.invalid'
};

/** The game document URL for a packaged desktop host, or null outside it. */
export function gameFrameURL(hostOrigin: string): string | null {
  const origin = gameOrigins[hostOrigin];
  return origin ? `${origin}/game.html` : null;
}
