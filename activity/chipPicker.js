const denominations = [10, 25, 100, 500, 1000];

export function chipPicker(input, { targets = [], denominationOnly = false } = {}) {
  const tray = document.createElement('div');
  tray.className = 'casino-chip-tray';
  input.before(tray);
  input.hidden = true;
  let selected;
  let placed = [];
  let active;
  const readTotal = () => placed.reduce((sum, chip) => sum + chip, 0);
  const limit = () => Number(input.max || Infinity);
  const total = document.createElement('output');
  total.setAttribute('aria-live', 'polite');
  const buttons = denominations.map(value => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'casino-chip';
    button.textContent = value.toLocaleString();
    button.onclick = () => { selected = value; render(); };
    tray.append(button);
    return button;
  });
  function add(target) {
    if (input.disabled || selected === undefined) return;
    const existing = target === active ? readTotal() : 0;
    if (existing + selected > limit()) return;
    if (target !== active) placed = [];
    active = target;
    placed.push(selected);
    render();
  }
  function remove() {
    if (input.disabled) return;
    placed.pop();
    render();
  }
  function action(label, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = handler;
    tray.append(button);
    return button;
  }
  const spot = !denominationOnly && !targets.length ? action('Place chip', () => add(spot)) : null;
  const undo = !denominationOnly ? action('Remove chip', remove) : null;
  for (const target of spot ? [spot] : targets) {
    target.onclick = () => add(target);
    target.oncontextmenu = event => {
      event.preventDefault();
      if (active === target) remove();
    };
  }
  if (!denominationOnly) tray.append(total);
  function render() {
    if (selected > limit()) selected = undefined;
    const amount = readTotal();
    input.value = denominationOnly ? (selected ?? "") : amount;
    buttons.forEach((button, index) => {
      button.hidden = denominations[index] > limit();
      button.disabled = input.disabled;
      button.setAttribute('aria-pressed', denominations[index] === selected);
    });
    if (undo) undo.disabled = input.disabled || amount === 0;
    if (spot) spot.disabled = input.disabled || selected === undefined || amount + selected > limit();
    total.textContent = amount.toLocaleString() + ' pts';
    for (const target of targets) {
      target.setAttribute('aria-pressed', target === active && amount > 0);
      if (target === active && amount) target.dataset.wager = total.textContent;
      else delete target.dataset.wager;
    }
  }
  new MutationObserver(render).observe(input, { attributes: true, attributeFilter: ['disabled', 'max'] });
  render();
  return { get target() { return active; } };
}
