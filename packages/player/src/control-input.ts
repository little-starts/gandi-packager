type SendInput = (device: string, data: Record<string, unknown>) => void;
type JoystickPosition = {id: string; direction: number; distance: number};
const canonicalKey = (key: string) => key.length === 1 ? key.toLowerCase() : key;

/** Shared ownership keeps a touch release from releasing a physical or second touch key. */
export class ControlInput {
  private keys = new Map<string, {key: string; keyCode?: number; owners: Set<string>}>();
  private owners = new Map<string, string>();
  private pointers = new Map<number, {key: string} | JoystickPosition>();
  constructor(private send: SendInput) {}
  key(owner: string, key: string, down: boolean, keyCode?: number) {
    const id = down ? canonicalKey(key) : this.owners.get(owner) || canonicalKey(key), previous = this.keys.get(id);
    if (down) {
      const prior = this.owners.get(owner);
      if (prior && prior !== id) this.key(owner, prior, false);
      const state = previous || {key: id, keyCode, owners: new Set<string>()};
      this.owners.set(owner, id);
      state.owners.add(owner); this.keys.set(id, state);
      this.send('keyboard', {key: state.key, ...(keyCode === undefined ? {} : {keyCode}), isDown: true});
    } else {
      this.owners.delete(owner);
      if (previous?.owners.delete(owner) && !previous.owners.size) {
        this.keys.delete(id); this.send('keyboard', {key: previous.key, isDown: false});
      }
    }
  }
  press(pointer: number, key: string) {
    this.release(pointer); this.pointers.set(pointer, {key}); this.key(`pointer:${pointer}`, key, true);
  }
  beginJoystick(pointer: number, id: string): boolean {
    if ([...this.pointers.values()].some(value => 'id' in value && value.id === id)) return false;
    this.release(pointer); this.pointers.set(pointer, {id, direction: 0, distance: 0}); return true;
  }
  move(pointer: number, x: number, y: number, radius: number) {
    const state = this.pointers.get(pointer);
    if (!state || !('id' in state)) return;
    state.direction = x === 0 && y === 0 ? 0 : Math.round(Math.atan2(x, -y) * 180 / Math.PI);
    state.distance = Math.min(100, Math.round(Math.hypot(x, y) / Math.max(1, radius) * 100));
    this.send('joystick', {...state});
  }
  repeat() {
    const repeated = new Set<string>();
    for (const state of this.pointers.values()) {
      if ('id' in state) this.send('joystick', {...state});
      else if (!repeated.has(state.key)) {repeated.add(state.key); this.send('keyboard', {key: state.key, isDown: true});}
    }
  }
  release(pointer: number) {
    const state = this.pointers.get(pointer); if (!state) return;
    this.pointers.delete(pointer);
    if ('id' in state) this.send('joystick', {id: state.id, direction: 0, distance: 0});
    else this.key(`pointer:${pointer}`, state.key, false);
  }
  releasePointers() {for (const pointer of this.pointers.keys()) this.release(pointer);}
  releaseAll() {
    this.releasePointers();
    for (const state of this.keys.values()) this.send('keyboard', {key: state.key, isDown: false});
    this.keys.clear(); this.owners.clear();
    this.send('mouse', {isDown: false});
  }
}
