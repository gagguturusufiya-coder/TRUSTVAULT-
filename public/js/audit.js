(function () {
  const verifyBtn = document.getElementById('verify-chain-btn');
  if (verifyBtn) {
    verifyBtn.addEventListener('click', async () => {
      const resultBox = document.getElementById('verify-result');
      verifyBtn.disabled = true;
      verifyBtn.textContent = 'Verifying...';

      try {
        const res = await fetch('/api/admin/audit/verify');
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
