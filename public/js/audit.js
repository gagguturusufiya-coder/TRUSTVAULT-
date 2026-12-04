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

  const verifyBtn = document.getElementById('verify-chain-btn');
  if (verifyBtn) {
    verifyBtn.addEventListener('click', async () => {
      const resultBox = document.getElementById('verify-result');
      verifyBtn.disabled = true;
      verifyBtn.textContent = 'Verifying...';

      try {
        const res = await fetch('/api/audit/verify');
        const data = await res.json();

        resultBox.className = 'alert show ' + (data.valid ? 'alert-success' : 'alert-error');
        if (data.valid) {
          resultBox.textContent = `Audit chain verified: ${data.totalEntries} entries intact (no tampering detected).`;
        } else {
          resultBox.textContent = `Audit chain BROKEN at seq #${data.firstBrokenSeq}: ${data.reason} (total entries: ${data.totalEntries}).`;
        }
      } catch (err) {
        resultBox.className = 'alert show alert-error';
        resultBox.textContent = 'Failed to verify audit chain.';
      } finally {
        verifyBtn.disabled = false;
        verifyBtn.textContent = 'Verify Audit Chain';
      }
    });
  }
})();
