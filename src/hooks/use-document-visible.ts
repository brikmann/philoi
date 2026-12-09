// Native: the app is either the foreground window or not running its UI at all, and the OS already
// scopes screen-on flags to the foreground (see lock-in/session.tsx). Always true. The web build
// resolves use-document-visible.web.ts, which tracks the tab's visibility.
export function useDocumentVisible(): boolean {
  return true;
}
