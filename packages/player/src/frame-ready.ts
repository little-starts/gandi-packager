/** A suspended background rAF must never leave a finished project behind its cover. */
export function waitForPlayerFrame(): Promise<void> {
  return new Promise(resolve => {
    let frame = 0;
    const finish = () => {clearTimeout(timer); cancelAnimationFrame(frame); resolve();};
    const timer = setTimeout(finish, 250);
    frame = requestAnimationFrame(() => {frame = requestAnimationFrame(finish);});
  });
}
