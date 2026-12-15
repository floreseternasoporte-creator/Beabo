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

/* Drex · navegación móvil: Notificaciones junto a Buscar y Chat. */
(() => {
  'use strict';
  function installNotificationsTab() {
    const track = document.getElementById('bottom-nav-track');
    const nav = document.getElementById('bottom-nav');
    const badge = document.getElementById('unread-notifications-count');
    const bell = badge && badge.closest('button');
    const chat = document.getElementById('nav-btn-2');
    if (!nav || !track || !bell || !chat || chat.parentNode !== track ||
        document.getElementById('nav-btn-notifications')) return;
    if (!bell.closest('#top-nav')) return;
    // Move the original control: preserve the click handler, translated label
    // and the unique badge ID used by the notification subscription.
    bell.id = 'nav-btn-notifications';
    bell.className = 'nav-btn flex-1 p-2 flex items-center justify-center text-gray-400 transition-all duration-300 active:opacity-80 relative';
    bell.setAttribute('aria-controls', 'notifications-modal');
    const icon = bell.querySelector('svg');
    if (icon) {
      icon.setAttribute('stroke-width', '1.75');
      const wrapper = document.createElement('span');
      wrapper.className = 'relative inline-flex';
      bell.insertBefore(wrapper, icon);
      wrapper.append(icon, badge);
      badge.style.top = '-3px';
      badge.style.right = '-5px';
      badge.style.pointerEvents = 'none';
      badge.setAttribute('role', 'status');
    }
    track.insertBefore(bell, chat);
    // The legacy tab indices remain unchanged for Home/Search/Chat/Profile.
    // Calculate the indicator from visual order, now five equally sized tabs.
    const indicator = document.getElementById('nav-active-indicator');
    function syncIndicator() {
      if (!indicator) return;
      const buttons = Array.from(track.children).filter(el => el.classList.contains('nav-btn'));
      const selected = buttons.findIndex(el => el.classList.contains('nav-active'));
      if (selected < 0 || !buttons.length) return;
      indicator.style.width = (100 / buttons.length) + '%';
      indicator.style.left = (selected * 100 / buttons.length) + '%';
    }
    new MutationObserver(syncIndicator).observe(track, {
      subtree: true, attributes: true, attributeFilter: ['class']
    });
    syncIndicator();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', installNotificationsTab, {once:true});
  } else {
    installNotificationsTab();
  }
})();
