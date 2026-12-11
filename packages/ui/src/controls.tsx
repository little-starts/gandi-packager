import {useId, type ReactNode} from 'react';

/** A titled block of setting rows, drawn as one rounded surface. */
export function Group({title, hint, children}: {title: ReactNode; hint?: ReactNode; children: ReactNode}) {
  return <section className="gp-group">
    <h3 className="gp-group-title">{title}</h3>
    <div className="gp-rows">{children}</div>
    {hint && <p className="gp-group-hint">{hint}</p>}
  </section>;
}

/** One setting: a label (and optional hint) on the left, its control on the right. */
export function Field({label, hint, children, off, wide}: {label: ReactNode; hint?: ReactNode; children?: ReactNode; off?: boolean; wide?: boolean}) {
  return <div className={`gp-row${off ? ' is-off' : ''}${wide ? ' is-wide' : ''}`}>
    <div className="gp-lbl">{label}{hint && <small className="gp-hint">{hint}</small>}</div>
    {children !== undefined && <div className="gp-ctl">{children}</div>}
  </div>;
}

/**
 * A boolean setting. The whole row is the label so the text toggles the switch,
 * and the label text stays a direct text child for assistive technology and tests.
 */
export function Toggle({label, hint, checked, disabled, note, onChange}: {
  label: string; hint?: ReactNode; checked: boolean; disabled?: boolean; note?: ReactNode; onChange(value: boolean): void;
}) {
  return <label className={`gp-row gp-toggle${disabled ? ' is-off' : ''}`}>{label}
    {hint && <small className="gp-hint">{hint}</small>}
    {note && <span className="gp-tag gp-toggle-note">{note}</span>}
    <input type="checkbox" role="switch" className="gp-switch" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)}/>
  </label>;
}

/** A small set of mutually exclusive choices shown inline. */
export function Segmented<T extends string | number>({value, options, disabled, label, onChange}: {
  value: T; options: readonly (readonly [T, string])[]; disabled?: boolean; label: string; onChange(value: T): void;
}) {
  return <div className="gp-seg" role="radiogroup" aria-label={label}>
    {options.map(([option, text]) => <button key={String(option)} type="button" role="radio" aria-checked={option === value}
      className={option === value ? 'is-on' : ''} disabled={disabled} onClick={() => onChange(option)}>{text}</button>)}
  </div>;
}

/** Large choice cards, used where each choice needs a short explanation. */
export function Choices<T extends string>({value, options, label, onChange}: {
  value: T; options: readonly {value: T; title: string; detail: string}[]; label: string; onChange(value: T): void;
}) {
  return <div className={`gp-opts gp-opts-${options.length}`} role="radiogroup" aria-label={label}>
    {options.map(option => <button key={option.value} type="button" role="radio" aria-checked={option.value === value}
      className={`gp-opt${option.value === value ? ' is-on' : ''}`} onClick={() => onChange(option.value)}>
      <b>{option.title}</b><span>{option.detail}</span>
    </button>)}
  </div>;
}

/** A button that opens the file picker; the input stays focusable for keyboards. */
export function FileButton({children, accept, multiple, disabled, small = true, onFiles}: {
  children: ReactNode; accept?: string; multiple?: boolean; disabled?: boolean; small?: boolean; onFiles(files: File[]): void;
}) {
  const id = useId();
  return <span className={`gp-file${disabled ? ' is-disabled' : ''}`}>
    <input id={id} type="file" accept={accept} multiple={multiple} disabled={disabled} onChange={event => {
      const files = [...event.target.files || []]; event.target.value = '';
      if (files.length) onFiles(files);
    }}/>
    <label htmlFor={id} className={`gp-btn${small ? ' sm' : ''}`}>{children}</label>
  </span>;
}

/** Long licence text, out of the way until asked for. */
export function Notices({title, text}: {title: string; text: string}) {
  return <details className="gp-notices"><summary>{title}</summary><pre>{text}</pre></details>;
}
