// Page frame: translucent navigation bar + iOS large title that collapses into the bar on scroll.
import { h, icon } from '../ui.js';

export function frame({ title, subtitle, back, left, right, wide = false, largeTitle = true }) {
  const navTitle = h('div', { class: 'navbar-title' }, title);
  const leftEl = h('div', { class: 'navbar-left' });
  if (back) {
    leftEl.append(h('a', { class: 'nav-btn back', href: back.href, 'aria-label': `Back to ${back.label}` }, icon('back'), h('span', {}, back.label)));
  }
  if (left) leftEl.append(left);
  const rightEl = h('div', { class: 'navbar-right' }, right || null);
  const navbar = h('header', { class: `navbar ${largeTitle ? '' : 'always'}` }, h('div', { class: 'navbar-inner' }, leftEl, navTitle, rightEl));
  const header = largeTitle
    ? h('div', { class: 'page-header' }, h('div', { class: 'grow' }, h('h1', { class: 'large-title' }, title), subtitle ? h('div', { class: 'sub subhead secondary' }, subtitle) : null))
    : null;
  const content = h('div', { class: `page ${wide ? 'wide' : ''}` }, header);
  const el = h('div', {}, navbar, content);

  // collapse the large title into the bar once it scrolls under it
  if (header) {
    const io = new IntersectionObserver(([entry]) => entry.target.isConnected && navbar.classList.toggle('scrolled', !entry.isIntersecting), { rootMargin: '-50px 0px 0px 0px' });
    requestAnimationFrame(() => io.observe(header));
  } else {
    const onScroll = () => {
      // The page was left: stop listening (these used to pile up).
      if (!navbar.isConnected) window.removeEventListener('scroll', onScroll);
      else navbar.classList.toggle('scrolled', window.scrollY > 4);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
  }
  return { el, content, navbar, setRight: (node) => rightEl.replaceChildren(node) };
}

export function section(title, children, { footer, action, plain = false } = {}) {
  return h('section', { class: 'section' },
    title ? h('div', { class: `section-header ${plain ? 'plain' : ''}` }, h('span', {}, title), action || null) : null,
    children,
    footer ? h('div', { class: 'section-footer' }, footer) : null);
}

export function list(...rows) {
  return h('div', { class: 'list' }, rows);
}
