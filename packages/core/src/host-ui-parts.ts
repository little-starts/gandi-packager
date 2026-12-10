/** Fixed host-owned targets; uploaded packages never supply selectors or HTML. */
export const hostUIParts = {
  menu: ['panel', 'title', 'close', 'start', 'pause', 'stop', 'fullscreen', 'licenses'],
  start: ['panel', 'button', 'backdrop'],
  loading: ['panel', 'background', 'intro', 'mark', 'title', 'footer', 'tip', 'progress', 'backdrop'],
  error: ['panel', 'message', 'backdrop'],
  licenses: ['dialog', 'body', 'close']
} as const;
export type HostUIPart = typeof hostUIParts[keyof typeof hostUIParts][number];
