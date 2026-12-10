/** Fixed names for existing player/GUI controls; never selectors or executable nodes. */
export const nativeUIParts = {
  question: ['prompt', 'input', 'submit'],
  monitor: ['label', 'value', 'largeValue', 'slider', 'listHeader', 'listRows', 'listRow', 'listIndex', 'listValue', 'listInput', 'listDelete', 'listEmpty', 'listFooter', 'listAdd', 'listResize'],
  stageOverlay: ['video', 'image', 'frame'],
  virtualControls: ['button', 'pressedButton', 'label', 'joystick', 'pressedJoystick', 'knob', 'pressedKnob']
} as const;
export type NativeUIPart = typeof nativeUIParts[keyof typeof nativeUIParts][number];
export interface NativeUIGrid {
  /** Up to six rows/columns. Each named area must form one rectangle. */
  areas: string[][];
  /** Positive bounded track weights, defaulting to equal widths. */
  columns?: number[];
}
type GridKind = 'question' | 'monitor' | 'monitorList';
const required: Record<GridKind, readonly string[]> = {
  question: ['prompt', 'input', 'submit'],
  monitor: ['label', 'value', 'slider'],
  monitorList: ['header', 'rows', 'footer']
};

export function validateNativeUIGrid(value: unknown, kind: GridKind, decorated = false): NativeUIGrid {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Native UI layout must be an object.');
  const grid = value as Record<string, unknown>;
  if (Object.keys(grid).some(key => !['areas', 'columns'].includes(key))) throw new Error('Unsupported native UI layout property.');
  const rows = grid.areas;
  if (!Array.isArray(rows) || !rows.length || rows.length > 6 || rows.some(row => !Array.isArray(row) || !row.length || row.length > 6)) throw new Error('Native UI layout must have one to six rows and columns.');
  const width = rows[0].length;
  const names = [...required[kind], ...(kind !== 'monitorList' ? ['decoration'] : [])];
  for (const row of rows) {
    if (row.length !== width || row.some((name: unknown) => typeof name !== 'string' || name !== '.' && !names.includes(name))) throw new Error('Native UI layout contains an unknown part or uneven row.');
  }
  const present = new Set(rows.flat());
  if ([...required[kind], ...(decorated ? ['decoration'] : [])].some(name => !present.has(name))) throw new Error('Native UI layout must retain every original control and configured decoration.');
  for (const name of present) {
    if (name === '.') continue;
    const cells = rows.flatMap((row, y) => row.flatMap((cell: string, x: number) => cell === name ? [{x, y}] : []));
    const xs = cells.map(cell => cell.x), ys = cells.map(cell => cell.y);
    const area = (Math.max(...xs) - Math.min(...xs) + 1) * (Math.max(...ys) - Math.min(...ys) + 1);
    if (area !== cells.length) throw new Error('Each native UI area must be one rectangle.');
  }
  const columns = grid.columns;
  if (columns !== undefined && (!Array.isArray(columns) || columns.length !== width || columns.some(weight => typeof weight !== 'number' || !Number.isFinite(weight) || weight < .25 || weight > 4))) throw new Error('Native UI columns must have one bounded numeric weight per column.');
  return {areas: rows.map(row => [...row]), ...(columns ? {columns: [...columns as number[]]} : {})};
}
