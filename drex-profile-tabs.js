(() => {
  'use strict';
  const mobile = matchMedia('(max-width: 1023px)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const translate = label => typeof appT === 'function' ? appT(label) : label;

  document.querySelectorAll('.xp-tabs').forEach(bar => {
    const list = bar.querySelector('.xp-tablist');
    const more = bar.querySelector('.xp-tab-more');
    if (!list || !more) return;
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    const visibleTabs = () => tabs.filter(tab => !tab.hidden && getComputedStyle(tab).display !== 'none');
    const getSelected = () => {
      const current = visibleTabs();
      return current.find(tab => tab.getAttribute('aria-selected') === 'true') || current[0];
    };
    const behavior = () => reducedMotion.matches ? 'auto' : 'smooth';
    const end = () => list.scrollWidth - list.clientWidth - list.scrollLeft < 2;

    function paintArrow() {
      const visible = mobile.matches && bar.clientWidth > 0 && list.scrollWidth > bar.clientWidth + 1;
      more.hidden = !visible;
      if (!visible) return;
      const previous = end();
      more.classList.toggle('xp-tab-prev', previous);
      more.setAttribute('aria-label', translate(previous ? 'Anterior' : 'Siguiente'));
    }

    function reveal(tab) {
      if (!tab || !list.clientWidth) return;
      const bounds = list.getBoundingClientRect();
      const item = tab.getBoundingClientRect();
      const delta = item.left < bounds.left ? item.left - bounds.left
        : item.right > bounds.right ? item.right - bounds.right : 0;
      if (delta) list.scrollBy({left: delta, behavior: 'auto'});
    }

    function syncSelection() {
      const selected = getSelected();
      tabs.forEach(tab => { tab.tabIndex = tab === selected ? 0 : -1; });
      reveal(selected);
      paintArrow();
    }

    more.addEventListener('click', () => {
      list.scrollTo({left: end() ? 0 : list.scrollWidth, behavior: behavior()});
    });
    list.addEventListener('scroll', paintArrow, {passive: true});
    list.addEventListener('keydown', event => {
      const current = visibleTabs();
      const index = current.indexOf(event.target);
      if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
      let target;
      if (event.key === 'ArrowLeft') target = current[(index - 1 + current.length) % current.length];
      else if (event.key === 'ArrowRight') target = current[(index + 1) % current.length];
      else if (event.key === 'Home') target = current[0];
      else if (event.key === 'End') target = current[current.length - 1];
      else return;
      event.preventDefault();
      target.focus({preventScroll: true});
      target.click();
      reveal(target);
    });
    const observer = new MutationObserver(syncSelection);
    tabs.forEach(tab => observer.observe(tab, {attributes: true, attributeFilter: ['aria-selected']}));
    if ('ResizeObserver' in window) {
      const resize = new ResizeObserver(paintArrow);
      resize.observe(bar);
      tabs.forEach(tab => resize.observe(tab));
    }
    window.addEventListener('resize', paintArrow, {passive: true});
    syncSelection();
  });
})();

// Tu 2026 en Drex — desactivado temporalmente, sin borrar su código ni datos.
(() => {
  'use strict';
  const DREX_RECAP_2026_ENABLED = false;
  if (DREX_RECAP_2026_ENABLED) return;
  const style = document.createElement('style');
  style.id = 'drex-recap-2026-disabled';
  style.textContent = '.dw-chip, #dw-root { display: none !important; }';
  document.head.appendChild(style);
  const root = document.getElementById('dw-root');
  if (root) {
    const audio = root.querySelector('#dw-audio');
    if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
    root.remove();
  }
  document.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('.dw-chip')) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
})();
