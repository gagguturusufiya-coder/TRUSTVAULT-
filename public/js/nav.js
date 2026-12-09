(function () {
  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.getAttribute('content') : '';
  }

  window.tvToast = function tvToast(type, message) {
    const container = document.getElementById('toast-container');
    if (!container || !message) return;
    const el = document.createElement('div');
    el.className = `toast ${type === 'error' ? 'toast-error' : 'toast-success'}`;
    el.textContent = message;
    container.appendChild(el);
    window.setTimeout(() => {
      el.remove();
    }, 4000);
  };

  const shell = document.getElementById('app-shell');
  const collapseBtn = document.getElementById('sidebar-collapse-btn');
  if (shell && collapseBtn) {
    if (window.sessionStorage && window.sessionStorage.getItem('tv_sidebar_collapsed') === '1') {
      shell.classList.add('sidebar-collapsed');
    }
    collapseBtn.addEventListener('click', () => {
      shell.classList.toggle('sidebar-collapsed');
      if (window.sessionStorage) {
        window.sessionStorage.setItem(
          'tv_sidebar_collapsed',
          shell.classList.contains('sidebar-collapsed') ? '1' : '0'
        );
      }
    });
  }

  const mobileBtn = document.getElementById('mobile-menu-btn');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (shell && mobileBtn) {
    mobileBtn.addEventListener('click', () => {
      shell.classList.toggle('mobile-nav-open');
    });
  }
  if (shell && backdrop) {
    backdrop.addEventListener('click', () => {
      shell.classList.remove('mobile-nav-open');
    });
  }

  const topSearch = document.getElementById('topbar-search-input');
  const docSearch = document.getElementById('doc-search');
  if (topSearch && docSearch) {
    topSearch.addEventListener('input', () => {
      docSearch.value = topSearch.value;
      docSearch.dispatchEvent(new Event('input'));
    });
  }

  document.querySelectorAll('.view-toggle').forEach((group) => {
    const listId = group.getAttribute('data-list-target');
    const gridId = group.getAttribute('data-grid-target');
    const listEl = listId ? document.getElementById(listId) : null;
    const gridEl = gridId ? document.getElementById(gridId) : null;

    group.querySelectorAll('.view-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-view-mode');
        group.querySelectorAll('.view-mode-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        if (listEl && gridEl) {
          listEl.classList.toggle('hidden', mode === 'grid');
          gridEl.classList.toggle('hidden', mode !== 'grid');
        }
      });
    });
  });

  // Enhance every <select> dropdown with an animated downward (▼) / upward (▲) arrow.
  document.querySelectorAll('select').forEach((sel) => {
    if (sel.closest('.select-wrap')) return;
    const wrap = document.createElement('div');
    wrap.className = 'select-wrap';
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);

    const arrow = document.createElement('span');
    arrow.className = 'select-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.innerHTML =
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
    wrap.appendChild(arrow);

    let isOpen = false;
    const setOpen = (open) => {
      isOpen = open;
      wrap.classList.toggle('is-open', open);
    };

    sel.addEventListener('mousedown', () => {
      setOpen(!isOpen);
    });
    sel.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        setOpen(true);
      } else if (e.key === 'Escape' || e.key === 'Tab') {
        setOpen(false);
      }
    });
    sel.addEventListener('change', () => setOpen(false));
    sel.addEventListener('blur', () => setOpen(false));
  });

  // Right-side slide-out Profile panel inside Dashboard (keeps dashboard visible behind)
  const profileDrawer = document.getElementById('profile-drawer');
  const profileBackdrop = document.getElementById('profile-drawer-backdrop');
  const profileCloseBtn = document.getElementById('profile-drawer-close');
  if (profileDrawer && profileBackdrop) {
    const dashboardLink = document.querySelector('.sidebar-link[href="/dashboard"]');
    const profileLink = document.querySelector('.sidebar-link[href="/profile"]');

    function setProfileDrawerOpen(open) {
      profileDrawer.classList.toggle('open', open);
      profileBackdrop.classList.toggle('open', open);
      profileDrawer.setAttribute('aria-hidden', open ? 'false' : 'true');
      profileBackdrop.setAttribute('aria-hidden', open ? 'false' : 'true');

      if (dashboardLink) dashboardLink.classList.toggle('active', !open);
      if (profileLink) profileLink.classList.toggle('active', open);
      if (shell) shell.classList.remove('mobile-nav-open');
    }

    document.querySelectorAll('a[href="/profile"]').forEach((link) => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        setProfileDrawerOpen(true);
      });
    });

    if (profileCloseBtn) {
      profileCloseBtn.addEventListener('click', () => setProfileDrawerOpen(false));
    }
    profileBackdrop.addEventListener('click', () => setProfileDrawerOpen(false));

    if (dashboardLink) {
      dashboardLink.addEventListener('click', (e) => {
        if (profileDrawer.classList.contains('open')) {
          e.preventDefault();
          setProfileDrawerOpen(false);
        }
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && profileDrawer.classList.contains('open')) {
        // Close top-most modal first if one is open; otherwise close the profile drawer.
        const openModal = document.querySelector('.modal-backdrop.open');
        if (!openModal) {
          setProfileDrawerOpen(false);
        }
      }
    });
  }

  document.querySelectorAll('#logout-btn, [data-logout-btn]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Logging out...';
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { 'x-csrf-token': getCsrfToken() },
        });
      } finally {
        window.location.href = '/login';
      }
    });
  });
})();
