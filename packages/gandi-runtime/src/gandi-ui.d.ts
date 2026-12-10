// Minimal host-facing declarations. Implementations come unchanged from the pinned snapshot.
declare module '@gandi-ui/MonitorLayer' {
  const component: import('react').ComponentType<{scale: number}>;
  export default component;
}
declare module '@gandi-ui/Question' {
  const component: import('react').ComponentType;
  export default component;
}
declare module '@gandi-ui/Toasts' {
  const component: import('react').ComponentType;
  export default component;
}
declare module '@/vm/question' {
  export function installQuestionCarrier(vm: any): void;
}
