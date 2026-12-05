(function () {
  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.getAttribute('content') : '';
  }

  function showStatus(type, message) {
    const errBox = document.getElementById('dash-error');
    const okBox = document.getElementById('dash-success');
    if (errBox) errBox.classList.remove('show');
    if (okBox) okBox.classList.remove('show');

    const target = type === 'error' ? errBox : okBox;
    if (target) {
      target.textContent = message;
      target.classList.add('show');
    }
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('open');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('open');
  }

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal(btn.getAttribute('data-close-modal'));
    });
  });

  // Search & file-type filter
  const searchInput = document.getElementById('doc-search');
  const typeFilter = document.getElementById('doc-type-filter');
  function applyFilters() {
    const query = (searchInput ? searchInput.value : '').trim().toLowerCase();
    const typeVal = (typeFilter ? typeFilter.value : '').toLowerCase();

    document.querySelectorAll('.doc-row').forEach((row) => {
      const name = row.getAttribute('data-name') || '';
      const mime = row.getAttribute('data-mime') || '';
      const matchesName = !query || name.includes(query);
      const matchesType = !typeVal || mime.includes(typeVal);
      row.style.display = matchesName && matchesType ? '' : 'none';
    });
  }
  if (searchInput) searchInput.addEventListener('input', applyFilters);
  if (typeFilter) typeFilter.addEventListener('change', applyFilters);

  // Upload form
  const uploadForm = document.getElementById('upload-form');
  if (uploadForm) {
    uploadForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fileInput = document.getElementById('file-input');
      const submitBtn = document.getElementById('upload-submit');
      const file = fileInput && fileInput.files ? fileInput.files[0] : null;

      if (!file) {
        showStatus('error', 'Please select a file to upload.');
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        showStatus('error', 'File exceeds maximum allowed size (10 MB).');
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Uploading...';

      try {
        const formData = new FormData();
        formData.append('file', file);

        const res = await fetch('/api/documents/upload', {
          method: 'POST',
          headers: { 'x-csrf-token': getCsrfToken() },
          body: formData,
        });

        const data = await res.json();
        if (!res.ok) {
          showStatus('error', data.error || 'Upload failed');
          submitBtn.disabled = false;
          submitBtn.textContent = 'Upload Private File';
          return;
        }

        window.location.reload();
      } catch (err) {
        showStatus('error', 'Network error during upload.');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Upload Private File';
      }
    });
  }

  // Share Modal
  document.querySelectorAll('.open-share-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('share-doc-id').value = btn.getAttribute('data-doc-id');
      document.getElementById('share-modal-doc-name').textContent =
        'Document: ' + (btn.getAttribute('data-doc-name') || '');
      document.getElementById('share-modal-error').classList.remove('show');
      document.getElementById('share-identifier').value = '';
      openModal('share-modal');
    });
  });

  const shareModalForm = document.getElementById('share-modal-form');
  if (shareModalForm) {
    shareModalForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const docId = document.getElementById('share-doc-id').value;
      const identifier = document.getElementById('share-identifier').value.trim();
      const permission = document.getElementById('share-permission').value;
      const submitBtn = document.getElementById('share-submit-btn');
      const errBox = document.getElementById('share-modal-error');

      if (!identifier) return;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Sharing...';
      errBox.classList.remove('show');

      try {
        const res = await fetch(`/api/documents/${docId}/share`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': getCsrfToken(),
          },
          body: JSON.stringify({ identifier, permission }),
        });

        const data = await res.json();
        if (!res.ok) {
          errBox.textContent = data.error || 'Failed to share document';
          errBox.classList.add('show');
          submitBtn.disabled = false;
          submitBtn.textContent = 'Grant Access';
          return;
        }

        window.location.reload();
      } catch (err) {
        errBox.textContent = 'Network error while sharing.';
        errBox.classList.add('show');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Grant Access';
      }
    });
  }

  // Document Preview Modal
  document.querySelectorAll('.preview-doc-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const docId = btn.getAttribute('data-doc-id');
      const docName = btn.getAttribute('data-doc-name') || 'Document';
      const mime = (btn.getAttribute('data-doc-mime') || '').toLowerCase();
      const viewUrl = `/api/documents/${docId}/view`;

      document.getElementById('preview-modal-title').textContent = docName;
      document.getElementById('preview-new-tab').setAttribute('href', viewUrl);

      const body = document.getElementById('preview-body');
      body.textContent = '';

      if (mime.startsWith('image/')) {
        const img = document.createElement('img');
        img.src = viewUrl;
        img.alt = docName;
        img.style.maxWidth = '100%';
        img.style.maxHeight = '460px';
        img.style.display = 'block';
        img.style.margin = '0 auto';
        body.appendChild(img);
      } else if (mime === 'application/pdf' || mime === 'text/plain') {
        const frame = document.createElement('iframe');
        frame.src = viewUrl;
        frame.className = 'preview-frame';
        frame.title = docName;
        body.appendChild(frame);
      } else {
        const msg = document.createElement('p');
        msg.className = 'subtitle';
        msg.textContent =
          'Inline preview is supported for PDF, TXT, PNG, and JPG files. Click "Open in New Tab" to view this file.';
        body.appendChild(msg);
      }

      openModal('preview-modal');
    });
  });

  // Per-document Audit History Modal
  document.querySelectorAll('.open-history-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const docId = btn.getAttribute('data-doc-id');
      const docName = btn.getAttribute('data-doc-name') || 'Document';
      const body = document.getElementById('history-body');
      document.getElementById('history-modal-title').textContent = `Audit History — ${docName}`;
      body.textContent = 'Loading audit events...';
      openModal('history-modal');

      try {
        const res = await fetch(`/api/documents/${docId}/audit`);
        const data = await res.json();
        if (!res.ok) {
          body.textContent = data.error || 'Failed to load audit history.';
          return;
        }
        if (!data.logs || data.logs.length === 0) {
          body.textContent = 'No audit events recorded for this document.';
          return;
        }

        const table = document.createElement('table');
        const thead = document.createElement('thead');
        thead.innerHTML =
          '<tr><th>Seq</th><th>Action</th><th>Actor</th><th>Timestamp (UTC)</th><th>IP</th></tr>';
        table.appendChild(thead);

        const tbody = document.createElement('tbody');
        data.logs.forEach((log) => {
          const tr = document.createElement('tr');
          const cells = [
            `#${log.seq}`,
            log.action,
            log.actor ? log.actor.username : 'anonymous',
            new Date(log.timestamp).toISOString(),
            log.ip,
          ];
          cells.forEach((text) => {
            const td = document.createElement('td');
            td.textContent = text;
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        body.textContent = '';
        body.appendChild(table);
      } catch (err) {
        body.textContent = 'Network error loading audit history.';
      }
    });
  });

  // Revoke buttons
  document.querySelectorAll('.share-revoke-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const docId = btn.getAttribute('data-doc-id');
      const userId = btn.getAttribute('data-user-id');
      const label = btn.getAttribute('data-user-label') || 'this user';

      if (!window.confirm(`Immediately revoke access for ${label}?`)) {
        return;
      }

      btn.disabled = true;
      try {
        const res = await fetch(`/api/documents/${docId}/shares/${userId}`, {
          method: 'DELETE',
          headers: { 'x-csrf-token': getCsrfToken() },
        });

        const data = await res.json();
        if (!res.ok) {
          showStatus('error', data.error || 'Failed to revoke access');
          btn.disabled = false;
          return;
        }

        window.location.reload();
      } catch (err) {
        showStatus('error', 'Network error while revoking access.');
        btn.disabled = false;
      }
    });
  });

  // Delete document buttons
  document.querySelectorAll('.delete-doc-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const docId = btn.getAttribute('data-doc-id');
      const docName = btn.getAttribute('data-doc-name') || 'this document';

      if (!window.confirm(`Permanently delete "${docName}"? This cannot be undone.`)) {
        return;
      }

      btn.disabled = true;
      try {
        const res = await fetch(`/api/documents/${docId}`, {
          method: 'DELETE',
          headers: { 'x-csrf-token': getCsrfToken() },
        });

        const data = await res.json();
        if (!res.ok) {
          showStatus('error', data.error || 'Failed to delete document');
          btn.disabled = false;
          return;
        }

        window.location.reload();
      } catch (err) {
        showStatus('error', 'Network error while deleting document.');
        btn.disabled = false;
      }
    });
  });
})();
