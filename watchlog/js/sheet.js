// One reusable bottom sheet (a <dialog>) for adding, details and settings.
// Each opener passes render() plus optional event handlers. The phone's Back
// button closes the sheet instead of leaving the app.

let current = null;
const dialog = () => document.getElementById('sheet');

export function initSheet() {
  const d = dialog();
  d.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeSheet();
  });
  for (const type of ['click', 'input', 'change', 'submit', 'keydown']) {
    d.addEventListener(type, (e) => {
      if (type === 'submit') e.preventDefault();
      if (type === 'click') {
        if (e.target === d) return closeSheet(); // tap on the dimmed background
        if (e.target.closest('[data-close]')) return closeSheet();
      }
      current?.[type]?.(e);
    });
  }
  window.addEventListener('popstate', () => {
    if (d.open) finishClose();
  });
}

export function openSheet(spec) {
  const d = dialog();
  const previous = current;
  current = spec;
  previous?.close?.();
  d.replaceChildren();
  spec.render(d);
  if (!d.open) {
    d.showModal();
    history.pushState({ watchlogSheet: true }, '');
  }
  d.scrollTop = 0;
  spec.opened?.(d);
}

let waiting = [];

/** Close the sheet. The promise settles once it is really closed. */
export function closeSheet() {
  if (!dialog().open) return Promise.resolve();
  const done = new Promise((resolve) => waiting.push(resolve));
  if (history.state?.watchlogSheet) history.back(); // popstate finishes the close
  else finishClose();
  return done;
}

function finishClose() {
  const spec = current;
  current = null;
  spec?.close?.();
  dialog().close();
  const resolvers = waiting;
  waiting = [];
  for (const r of resolvers) r();
}

export const sheetIsOpen = () => dialog().open;
