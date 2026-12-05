(function () {
  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.getAttribute('content') : '';
  }

  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      logoutBtn.disabled = true;
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { 'x-csrf-token': getCsrfToken() },
        });
      } finally {
        window.location.href = '/login';
      }
    });
  }
})();
