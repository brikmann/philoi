import { useEffect, useState } from 'react';

function isVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}

// Web: whether this tab is the one on screen. The browser releases a Screen Wake Lock whenever the
// tab is hidden and never re-takes it, so the lock-in screen keys its wake lock on this to take it
// back when the tab returns.
export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(isVisible);
  useEffect(() => {
    const onChange = () => setVisible(isVisible());
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  return visible;
}
