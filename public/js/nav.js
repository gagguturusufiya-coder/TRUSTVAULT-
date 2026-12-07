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
