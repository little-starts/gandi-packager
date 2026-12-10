import type {NativeUIGrid, Presentation, UIStyle} from '@gandi-packager/core';

// Selectors are authored constants. Theme data can name parts, never selectors.
const question = '.gandi-stage-ui > .stage-question';
const monitor = '.gandi-stage-ui .monitor';
const scalar = `${monitor}:is(.is-default,.is-slider)`;
const overlay = '.bp-extension-overlays > .stage-overlay';
const virtual = '.bp-stage > .bp-virtual-controls';
const selectors = {
  question: {prompt: '.stage-question-ask', input: '.stage-question-input', submit: '.stage-question-send'},
  stageOverlay: {video: 'video', image: 'img', frame: 'iframe'},
  virtualControls: {
    button: '> .bp-virtual-control:not(.bp-joystick)', pressedButton: '> .bp-virtual-control.bp-held:not(.bp-joystick)',
    label: '> .bp-virtual-control > .bp-virtual-control-label',
    joystick: '> .bp-joystick', pressedJoystick: '> .bp-joystick.bp-held',
    knob: '> .bp-joystick > .bp-joystick-knob', pressedKnob: '> .bp-joystick.bp-held > .bp-joystick-knob'
  },
  monitor: {
    label: '.monitor-label', value: '.monitor-value', largeValue: '.monitor-large', slider: '.monitor-slider',
    listHeader: '.monitor-list-head', listRows: '.monitor-list-rows', listRow: '.monitor-list-row',
    listIndex: '.monitor-list-no', listValue: '.monitor-list-value', listInput: '.monitor-list-input',
    listDelete: '.monitor-list-del', listEmpty: '.monitor-list-empty', listFooter: '.monitor-list-foot',
    listAdd: '.monitor-list-add', listResize: '.monitor-list-resize'
  }
};
function declarations(style: UIStyle) {
  return Object.entries(style).map(([name, value]) => {
    if (name === 'accent') return `--g-accent:${value};accent-color:${value};`;
    const property = ({background: 'background-color', foreground: 'color', radius: 'border-radius', fontSize: 'font-size'} as Record<string,string>)[name] || name;
    // Category-colored value cells have original inline backgrounds.
    return `${property}:${typeof value === 'number' ? `${value}px` : value}${name === 'background' ? '!important' : ''};`;
  }).join('');
}
function gridRules(grid: NativeUIGrid, list = false) {
  const columns = (grid.columns || grid.areas[0].map(() => 1)).map(weight => `minmax(0,${weight}fr)`).join(' ');
  const rows = grid.areas.map(row => list && row.includes('rows') ? 'minmax(0,1fr)' : 'auto').join(' ');
  return `display:grid;grid-template-areas:${grid.areas.map(row => `"${row.join(' ')}"`).join(' ')};grid-template-columns:${columns};grid-template-rows:${rows};`;
}

/** Static CSS changes layout, never reparenting the original React inputs/buttons. */
export function gandiLayoutCSS(presentation: Presentation) {
  let css = '';
  for (const slot of ['question', 'monitor', 'stageOverlay', 'virtualControls'] as const) {
    const component = presentation.components[slot];
    if (!component) continue;
    const attribute = slot.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
    const scope = `[data-bp-${attribute}-theme] ${{question, monitor, stageOverlay: overlay, virtualControls: virtual}[slot]}`;
    if (slot === 'stageOverlay' && component.style) css += `${scope}{${declarations(component.style)}}`;
    if (slot === 'virtualControls') {
      const appearance = Object.fromEntries(Object.entries({...presentation.theme, ...component.style}).filter(([key]) => key !== 'gap' && key !== 'padding'));
      css += `${scope} > .bp-virtual-control{${declarations(appearance)}overflow:hidden}`;
      // The original joystick gradient would obscure a requested solid color.
      // Per-key PNG backgrounds remain intact.
      css += `${scope} > .bp-joystick{background-image:none}`;
    }
    for (const [part, style] of Object.entries(component.parts || {})) {
      const selector = (selectors[slot] as Record<string,string>)[part];
      if (selector) css += `${scope} ${selector}{${declarations(style)}}`;
    }
    if (component.layout && slot === 'question') {
      css += `${scope}{${gridRules(component.layout)}gap:var(--bp-question-gap)}${scope} .stage-question-row{display:contents}`;
      for (const [part, selector] of Object.entries(selectors.question)) css += `${scope} ${selector}{grid-area:${part}}`;
      css += `${scope} > .bp-stage-decoration{grid-area:decoration}`;
      // Keep the original input and submit usable as full grid items.
      css += `${scope} .stage-question-input,${scope} .stage-question-send{width:100%;height:100%;min-height:28px}`;
    }
    if (component.layout && slot === 'monitor') {
      const scope = `[data-bp-monitor-theme] ${scalar}`;
      css += `${scope}{${gridRules(component.layout)}padding:var(--bp-monitor-padding);gap:var(--bp-monitor-gap)}`;
      css += `${scope} .monitor-default,${scope} .monitor-row{display:contents}`;
      for (const part of ['label','value','slider']) css += `${scope} .monitor-${part}{grid-area:${part}}`;
      css += `${scope} > .bp-stage-decoration{grid-area:decoration}`;
    }
    if (component.listLayout && slot === 'monitor') {
      const scope = `[data-bp-monitor-theme] ${monitor} .monitor-list`;
      css += `${scope}{${gridRules(component.listLayout,true)}min-height:0}`;
      for (const [part, selector] of Object.entries({header:'.monitor-list-head',rows:'.monitor-list-rows',footer:'.monitor-list-foot'})) css += `${scope} > ${selector}{grid-area:${part};min-width:0;min-height:0}`;
    }
  }
  const placement=presentation.components.stage?.placement;
  if(placement)css+=`[data-bp-stage-theme] .bp-stage > .bp-stage-decoration[data-slot=stage]{left:${placement.x*100}%;top:${placement.y*100}%;width:${placement.width*100}%;height:${placement.height*100}%;overflow:hidden}`;
  return css;
}
