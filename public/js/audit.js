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

  // Audit search, date filter, activity type filter & pagination
  const searchInput = document.getElementById('audit-search');
  const actionFilter = document.getElementById('audit-action-filter');
  const dateFrom = document.getElementById('audit-date-from');
  const dateTo = document.getElementById('audit-date-to');
  const prevBtn = document.getElementById('audit-prev-btn');
  const nextBtn = document.getElementById('audit-next-btn');
  const pageInfo = document.getElementById('audit-page-info');
  const allRows = Array.from(document.querySelectorAll('.audit-row'));
  const allCards = Array.from(document.querySelectorAll('.audit-card'));

  if (allRows.length > 0) {
    const PAGE_SIZE = 15;
    let currentPage = 1;

    function matchesFilters(el) {
      const q = (searchInput ? searchInput.value : '').trim().toLowerCase();
      const action = actionFilter ? actionFilter.value : '';
      const from = dateFrom ? dateFrom.value : '';
      const to = dateTo ? dateTo.value : '';

      const rowSearch = el.getAttribute('data-search') || '';
      const rowAction = el.getAttribute('data-action') || '';
      const rowDate = el.getAttribute('data-date') || '';

      if (q && !rowSearch.includes(q)) return false;
      if (action && rowAction !== action) return false;
      if (from && rowDate < from) return false;
      if (to && rowDate > to) return false;
      return true;
    }

    function renderAuditTable() {
      const matchedIndices = [];
      allRows.forEach((row, idx) => {
        if (matchesFilters(row)) matchedIndices.push(idx);
      });

      const totalPages = Math.max(1, Math.ceil(matchedIndices.length / PAGE_SIZE));
      if (currentPage > totalPages) currentPage = totalPages;

      allRows.forEach((row) => {
        row.style.display = 'none';
      });
      allCards.forEach((card) => {
        card.style.display = 'none';
      });

      const start = (currentPage - 1) * PAGE_SIZE;
      matchedIndices.slice(start, start + PAGE_SIZE).forEach((idx) => {
        if (allRows[idx]) allRows[idx].style.display = '';
        if (allCards[idx]) allCards[idx].style.display = '';
      });

      if (pageInfo) {
        pageInfo.textContent = `Showing ${matchedIndices.length === 0 ? 0 : start + 1}–${Math.min(
          start + PAGE_SIZE,
          matchedIndices.length
        )} of ${matchedIndices.length} events (Page ${currentPage}/${totalPages})`;
      }
      if (prevBtn) prevBtn.disabled = currentPage <= 1;
      if (nextBtn) nextBtn.disabled = currentPage >= totalPages;
    }

    [searchInput, actionFilter, dateFrom, dateTo].forEach((el) => {
      if (el) {
        el.addEventListener('input', () => {
          currentPage = 1;
          renderAuditTable();
        });
        el.addEventListener('change', () => {
          currentPage = 1;
          renderAuditTable();
        });
      }
    });

    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (currentPage > 1) {
          currentPage -= 1;
          renderAuditTable();
        }
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        currentPage += 1;
        renderAuditTable();
      });
    }

    renderAuditTable();
  }
})();
