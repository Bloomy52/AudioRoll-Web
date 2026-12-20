// The app's ToolTip (Qt Basic style, with Main.qml's palette): one box, square, a divider-coloured edge, centred 3 px
// above its control and kept 6 px inside the window. PillButton and ToggleButton wait 500 ms; everything else shows at
// once. Tips wrap at 480 px, where the app's run as wide as the window. A control carries its text in data-tip, which is also its accessible description, as Accessible.description is
// in ToggleButton.qml. The app has no touch input: here a tap shows the tip of anything that does nothing when tapped
// (a label, a locked option), and a long press shows any other control's tip.
const GAP = 3, MARGIN = 6, BUTTON_DELAY = 500, HOLD = 500, TOUCH_SHOWN = 4000;

const box = Object.assign(document.createElement('div'), { className: 'tooltip', id: 'tooltip', hidden: true });
box.setAttribute('role', 'tooltip');
document.body.append(box);

let owner = null, timer = 0, hold = 0, holdAt = null;

export function setTip(el, text) {
  if (text) { el.dataset.tip = text; el.setAttribute('aria-description', text); }
  else { delete el.dataset.tip; el.removeAttribute('aria-description'); }
  if (el === owner) text ? place(el) : hide();
}

const tipOf = target => target instanceof Element ? target.closest('[data-tip]') : null;
const delayOf = el => (el.matches('.pill, .toggle') ? BUTTON_DELAY : 0);
// Tapping these does nothing else, so a tap is free to show the tip.
const passive = el => el.getAttribute('aria-disabled') === 'true' || !el.matches('button, a[href], input, select, textarea, [role="tab"]');

function place(el) {
  box.textContent = el.dataset.tip;
  // Measure from the window's corner: a fixed box with automatic width only grows as far as the window's right edge, so
  // measuring where the last tip was left would narrow and rewrap this one by however far right that was.
  box.style.left = '0px'; box.style.top = '0px';
  box.hidden = false;
  const r = el.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
  const x = Math.min(Math.max(MARGIN, r.left + (r.width - w) / 2), innerWidth - w - MARGIN);
  // Above, as the app draws it; below when the window has no room above.
  const y = r.top - h - GAP >= MARGIN ? r.top - h - GAP : Math.min(r.bottom + GAP, innerHeight - h - MARGIN);
  box.style.left = `${Math.round(x)}px`; box.style.top = `${Math.round(y)}px`;
}

function show(el, delay = 0) {
  clearTimeout(timer);
  if (el === owner && !box.hidden) return;
  owner = el;
  if (delay) timer = setTimeout(() => owner === el && el.isConnected && place(el), delay);
  else place(el);
}

function hide() {
  clearTimeout(timer); clearTimeout(hold);
  owner = null; box.hidden = true;
}

document.addEventListener('pointerover', e => {
  if (e.pointerType !== 'mouse') return;
  const el = tipOf(e.target);
  if (el) show(el, delayOf(el)); else if (owner) hide();
});
document.addEventListener('pointerout', e => {
  if (e.pointerType === 'mouse' && owner && !owner.contains(e.relatedTarget)) hide();
});
document.addEventListener('focusin', e => {
  const el = tipOf(e.target);
  // A tap focuses what it touched without :focus-visible; that must not close the tip the tap just showed.
  if (el && e.target.matches(':focus-visible')) show(el); else if (owner && !owner.contains(e.target)) hide();
});
document.addEventListener('focusout', () => { if (owner && !owner.matches(':hover')) hide(); });
// A press closes the tip, as CloseOnPressOutsideParent does; pressing a button means it is being used, not read.
document.addEventListener('pointerdown', e => {
  hide();
  if (e.pointerType === 'mouse') return;
  const el = tipOf(e.target);
  if (!el) return;
  holdAt = { x: e.clientX, y: e.clientY };
  hold = setTimeout(() => { holdAt = null; touchShow(el); }, HOLD);
}, true);
document.addEventListener('pointermove', e => {
  if (holdAt && Math.hypot(e.clientX - holdAt.x, e.clientY - holdAt.y) > 10) { clearTimeout(hold); holdAt = null; }
});
document.addEventListener('pointerup', e => {
  if (!holdAt) return;
  clearTimeout(hold); holdAt = null;
  const el = tipOf(e.target);
  if (el && passive(el)) touchShow(el);
});
document.addEventListener('pointercancel', () => { clearTimeout(hold); holdAt = null; });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && owner) hide(); }, true);
addEventListener('scroll', () => owner && hide(), true);
addEventListener('resize', () => owner && hide());

function touchShow(el) {
  show(el);
  timer = setTimeout(() => { if (owner === el) hide(); }, TOUCH_SHOWN);
}

// Tips written in the page.
document.querySelectorAll('[data-tip]').forEach(el => setTip(el, el.dataset.tip));
