import { storageNamespace } from '../../shared/identity';
// The demo runs only in the opaque-origin frame. It cannot read the parent's cookies,
// storage or DOM. Give the real UI disposable preferences before importing the app.
if (window.parent === window || window.origin !== 'null') {
  if (window.parent === window) location.replace('/#product');
} else {
  for (const key of ['localStorage', 'sessionStorage']) {
    const prefs = new Map<string, string>();
    Object.defineProperty(window, key, { value: {
      getItem: (k: string) => prefs.get(k) ?? null,
      setItem: (k: string, value: string) => prefs.set(k, String(value)),
      removeItem: (k: string) => prefs.delete(k),
      clear: () => prefs.clear(),
    } });
  }
  localStorage.setItem(`${storageNamespace}:comments:margin`, JSON.stringify({ narrow: true }));
  void import('./DemoWorkspace').catch(() => {
    document.getElementById('root')!.textContent = 'The sample workspace couldn’t load. Try Reset to reload it.';
  });
}
