import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** Something open on top of the page, which the Back button closes instead of leaving the page. */
let layer: { id: string; back: () => boolean } | null = null;
// history.back() finishes a moment later, and whatever changes the history in between has to wait for it.
let leaving = false;
const waiting: (() => void)[] = [];
const whenSettled = (change: () => void) => { if (leaving) waiting.push(change); else change(); };

addEventListener('popstate', () => {
  if (leaving) {
    leaving = false;
    waiting.splice(0).forEach((change) => change());
  } else if (layer && history.state?.layer !== layer.id) {
    const { id, back } = layer;
    if (back()) layer = null; else history.pushState({ layer: id }, '');
  }
  notify();
});

/** `back` closes the layer and returns true, or returns false to keep it open. Returns what to call once it is closed. */
export function openLayer(back: () => boolean): () => void {
  const id = crypto.randomUUID?.() ?? String(Math.random());
  let closed = false;
  whenSettled(() => { if (!closed) { history.pushState({ layer: id }, ''); layer = { id, back }; } });
  return () => {
    closed = true;
    if (layer?.id === id) layer = null;
    if (history.state?.layer === id) { leaving = true; history.back(); }
  };
}

export function go(path: string, replace = false) {
  whenSettled(() => {
    if (replace || (history.state?.layer && path !== location.pathname)) history.replaceState(null, '', path);
    else if (path !== location.pathname) history.pushState(null, '', path);
    notify();
  });
}
export const usePath = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => location.pathname);
