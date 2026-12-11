/* Line icons drawn on a 24-unit grid; colour follows currentColor. */
const paths = {
  upload: <><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></>,
  download: <><path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 19h16"/></>,
  lock: <><rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/></>,
  sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></>,
  moon: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>,
  globe: <><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></>,
  info: <><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 11v6M12 7.5v.01"/></>,
  play: <><circle cx="12" cy="12" r="8"/><path d="m10.5 9 4 3-4 3V9Z"/></>,
  loading: <><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 15h6"/></>,
  media: <><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></>,
  gamepad: <><rect x="2" y="7" width="20" height="11" rx="5"/><path d="M7 11v3M5.5 12.5h3M16 12h.01M18 14h.01"/></>,
  layers: <><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/></>,
  save: <><path d="M5 3h11l3 3v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3Z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/></>,
  puzzle: <path d="M10 3h4v3a2 2 0 1 0 4 0V3h3v7h-3a2 2 0 1 0 0 4h3v7h-7v-3a2 2 0 1 0-4 0v3H3v-7h3a2 2 0 1 0 0-4H3V3h7Z"/>,
  html: <path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>,
  zip: <><path d="M5 3h10l4 4v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"/><path d="M10 3v2h2v2h-2v2h2v2h-2v3"/></>,
  windows: <path d="M3 5.5 10.5 4.5v7H3zM13 4.2 21 3v8.5h-8zM3 13h7.5v6.5L3 18.5zM13 13h8v8l-8-1.2z"/>,
  apple: <><path d="M16.5 12.6c0-2.3 1.9-3.4 2-3.5a4.3 4.3 0 0 0-3.4-1.8c-1.4-.2-2.8.8-3.5.8s-1.9-.8-3.1-.8A4.6 4.6 0 0 0 4.6 10c-1.7 2.9-.4 7.2 1.2 9.5.8 1.1 1.7 2.4 2.9 2.4s1.6-.8 3-.8 1.8.8 3 .8 2-1.2 2.8-2.3a9 9 0 0 0 1.2-2.6 4 4 0 0 1-2.2-4.4Z"/><path d="M14.2 5.5A4 4 0 0 0 15.1 2.6a4 4 0 0 0-2.6 1.4 3.8 3.8 0 0 0-1 2.8 3.4 3.4 0 0 0 2.7-1.3Z"/></>,
  linux: <><path d="M12 3c-2 0-3 1.7-3 4 0 1.5-.4 2.6-1.4 4C6.4 12.7 5.5 14.6 6 17M12 3c2 0 3 1.7 3 4 0 1.5.4 2.6 1.4 4 1.2 1.7 2.1 3.6 1.6 6"/><path d="M5 19c1-1 2-.8 3 .2s2 1.8 4 1.8 3-.8 4-1.8 2-1.2 3-.2"/></>,
  android: <><path d="M5 11a7 7 0 0 1 14 0v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7Z"/><path d="M5 12h14M7.5 4.5 9 7M16.5 4.5 15 7"/><path d="M9.5 9.5h.01M14.5 9.5h.01"/></>,
  box: <><path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="m3 8 9 5 9-5M12 13v8"/></>,
  check: <><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></>,
  warn: <><path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4M12 17h.01"/></>,
  refresh: <><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4"/></>,
  swap: <path d="M4 7h13l-3-3M20 17H7l3 3"/>
} as const;
export type IconName = keyof typeof paths;
export function Icon({name, className = 'gp-i'}: {name: IconName; className?: string}) {
  return <svg className={className} viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>;
}

/** The Gandi 3 application mark, as drawn in docs/images/banner.svg. */
export function GandiMark({className}: {className?: string}) {
  return <svg className={className} viewBox="0 0 128 128" aria-hidden="true">
    <rect width="128" height="128" rx="30" fill="#0F1014" stroke="#ffffff" strokeOpacity=".12"/>
    <path d="M35.9 95.21A42 42 0 1 1 92.1 95.21" fill="none" stroke="#FFE600" strokeWidth="10" strokeLinecap="round" className="gp-mark-glow"/>
    <circle cx="64" cy="64" r="15.5" fill="none" stroke="#12E8E0" strokeWidth="10" className="gp-mark-glow"/>
  </svg>;
}
