// Menus drawn by the page, because the browser's own open on top of their button and ignore the app's looks.
// The <select> stays as the value that the rest of the app reads, sets and listens to; a button stands in for it.
let shut = null; // closes the menu that is open

export function menu(select) {
  const make = (tag, props) => Object.assign(document.createElement(tag), props);
  const name = select.getAttribute('aria-label'), button = make('button', { type: 'button', id: `${select.id || select.name}-menu`, className: 'menu' });
  const now = make('span', {});
  button.append(now);
  // Every choice takes up room in the button, so its width stays the same whichever is chosen.
  for (const { text } of select.options) button.append(make('i', { textContent: text, ariaHidden: 'true' }));
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  select.classList.add('data');
  select.after(button);

  const refresh = () => {
    const text = select.selectedOptions[0]?.text ?? '';
    now.textContent = text;
    button.setAttribute('aria-label', `${name}: ${text}`);
    button.hidden = select.hidden;
  };

  function open() {
    shut?.();
    const list = make('div', { className: 'menu-list', role: 'listbox', ariaLabel: name });
    const choices = [...select.options].filter((o) => !o.hidden), rows = choices.map((option) => {
      const row = make('button', { type: 'button', role: 'option', tabIndex: -1, textContent: option.text, ariaSelected: String(option.selected) });
      row.onclick = () => {
        close(true);
        if (select.value === option.value) return;
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        refresh();
      };
      return row;
    });
    list.append(...rows);
    document.body.append(list);
    // Under the button, or over it when there is no room below.
    const box = button.getBoundingClientRect(), gap = 6, edge = 8;
    list.style.minWidth = `${box.width}px`;
    const { offsetWidth: w, offsetHeight: h } = list, below = box.bottom + gap;
    list.style.left = `${Math.max(edge, Math.min(box.left, innerWidth - w - edge))}px`;
    list.style.top = `${below + h + edge <= innerHeight ? below : Math.max(edge, box.top - gap - h)}px`;
    button.setAttribute('aria-expanded', 'true');

    const outside = ({ target }) => { if (!list.contains(target) && !button.contains(target)) close(); };
    const away = () => close();
    function close(back = false) {
      shut = null;
      list.remove();
      button.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', outside, true);
      removeEventListener('resize', away);
      document.getElementById('sheet').removeEventListener('scroll', away);
      if (back) button.focus();
    }
    shut = close;
    document.addEventListener('pointerdown', outside, true);
    addEventListener('resize', away);
    document.getElementById('sheet').addEventListener('scroll', away);
    list.addEventListener('keydown', (event) => {
      const at = rows.indexOf(document.activeElement), last = rows.length - 1;
      const to = { ArrowDown: Math.min(at + 1, last), ArrowUp: Math.max(at - 1, 0), Home: 0, End: last }[event.key];
      if (event.key === 'Escape' || event.key === 'Tab') close(true);
      else if (to !== undefined) rows[to].focus();
      else return;
      event.preventDefault();
    });
    rows[Math.max(0, choices.indexOf(select.selectedOptions[0]))].focus({ preventScroll: true });
  }

  button.addEventListener('click', () => (button.getAttribute('aria-expanded') === 'true' ? shut(true) : open()));
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    open();
  });
  refresh();
  return refresh;
}
