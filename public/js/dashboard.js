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
    if (typeof window.tvToast === 'function') {
      window.tvToast(type, message);
    }
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('open');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('open');
    if (id === 'preview-modal') {
      const body = document.getElementById('preview-body');
      if (body) body.textContent = '';
    }
  }

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal(btn.getAttribute('data-close-modal'));
    });
  });

  // Search, file-type filter, and sorting
  const searchInput = document.getElementById('doc-search');
  const typeFilter = document.getElementById('doc-type-filter');
  const sortSelect = document.getElementById('doc-sort');
  const gridView = document.getElementById('owned-grid-view');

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

  function applySort() {
    if (!sortSelect) return;
    const mode = sortSelect.value;
    const containers = [
      ...document.querySelectorAll('.sortable-tbody'),
      ...document.querySelectorAll('.sortable-grid'),
      ...(gridView ? [gridView] : []),
    ];

    containers.forEach((container) => {
      const items = Array.from(container.children);
      items.sort((a, b) => {
        const nameA = a.getAttribute('data-name') || '';
        const nameB = b.getAttribute('data-name') || '';
        const dateA = Number(a.getAttribute('data-date') || 0);
        const dateB = Number(b.getAttribute('data-date') || 0);

        if (mode === 'date-asc') return dateA - dateB;
        if (mode === 'name-asc') return nameA.localeCompare(nameB);
        if (mode === 'name-desc') return nameB.localeCompare(nameA);
        return dateB - dateA;
      });
      items.forEach((item) => container.appendChild(item));
    });
  }

  if (searchInput) searchInput.addEventListener('input', applyFilters);
  if (typeFilter) typeFilter.addEventListener('change', applyFilters);
  if (sortSelect) sortSelect.addEventListener('change', applySort);

  // Upload form with Drag-and-Drop, client validation, and XHR progress bar
  const uploadForm = document.getElementById('upload-form');
  const dropZone = document.getElementById('drop-zone');
  const fileInput = document.getElementById('file-input');
  const selectedFileInfo = document.getElementById('selected-file-info');
  const selectedFileName = document.getElementById('selected-file-name');
  const selectedFileMeta = document.getElementById('selected-file-meta');
  const clearFileBtn = document.getElementById('clear-selected-file');
  const ALLOWED_EXTENSIONS = /\.(pdf|doc|docx|txt|xls|xlsx|ppt|pptx|png|jpg|jpeg)$/i;
  let activeFile = null;

  function formatFileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function setSelectedFile(file) {
    if (!file) {
      activeFile = null;
      if (fileInput) fileInput.value = '';
      if (selectedFileInfo) selectedFileInfo.classList.add('hidden');
      return;
    }
    if (!ALLOWED_EXTENSIONS.test(file.name || '')) {
      showStatus('error', 'Unsupported file type. Allowed: PDF, DOC, DOCX, TXT, XLS, XLSX, PPT, PPTX, PNG, JPG, JPEG.');
      setSelectedFile(null);
      return;
    }
    if (file.size === 0) {
      showStatus('error', 'Cannot upload an empty (0-byte) file.');
      setSelectedFile(null);
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showStatus('error', 'File exceeds maximum allowed size (10 MB).');
      setSelectedFile(null);
      return;
    }

    activeFile = file;
    if (selectedFileName) selectedFileName.textContent = file.name;
    if (selectedFileMeta) {
      selectedFileMeta.textContent = `${file.type || 'document'} • ${formatFileSize(file.size)}`;
    }
    if (selectedFileInfo) selectedFileInfo.classList.remove('hidden');
  }

  if (fileInput) {
    fileInput.addEventListener('change', () => {
      const f = fileInput.files && fileInput.files[0] ? fileInput.files[0] : null;
      setSelectedFile(f);
    });
  }

  if (clearFileBtn) {
    clearFileBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setSelectedFile(null);
    });
  }

  if (dropZone && fileInput) {
    ['dragenter', 'dragover'].forEach((evtName) => {
      dropZone.addEventListener(evtName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.add('drag-over');
      });
    });

    ['dragleave', 'drop'].forEach((evtName) => {
      dropZone.addEventListener(evtName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.remove('drag-over');
      });
    });

    dropZone.addEventListener('drop', (e) => {
      const dropped = e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files[0] : null;
      if (!dropped) return;
      try {
        const dt = new DataTransfer();
        dt.items.add(dropped);
        fileInput.files = dt.files;
      } catch {
        // Fallback: activeFile holds the dropped File object directly.
      }
      setSelectedFile(dropped);
    });
  }

  if (uploadForm) {
    uploadForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const submitBtn = document.getElementById('upload-submit');
      const progressWrap = document.getElementById('upload-progress-wrap');
      const progressFill = document.getElementById('upload-progress-fill');
      const progressLabel = document.getElementById('upload-progress-label');
      const file = activeFile || (fileInput && fileInput.files ? fileInput.files[0] : null);

      if (!file) {
        showStatus('error', 'Please select or drop a file to upload.');
        return;
      }
      if (!ALLOWED_EXTENSIONS.test(file.name || '')) {
        showStatus('error', 'Unsupported file type. Allowed: PDF, DOC, DOCX, TXT, XLS, XLSX, PPT, PPTX, PNG, JPG, JPEG.');
        return;
      }
      if (file.size === 0) {
        showStatus('error', 'Cannot upload an empty (0-byte) file.');
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        showStatus('error', 'File exceeds maximum allowed size (10 MB).');
        return;
      }

      const labelSpan = submitBtn.querySelector('span');
      submitBtn.disabled = true;
      if (labelSpan) labelSpan.textContent = 'Uploading...';
      else submitBtn.textContent = 'Uploading...';
      if (progressWrap) progressWrap.classList.add('show');

      const formData = new FormData();
      formData.append('file', file);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/documents/upload', true);
      xhr.setRequestHeader('x-csrf-token', getCsrfToken());

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && progressFill && progressLabel) {
          const pct = Math.round((evt.loaded / evt.total) * 100);
          progressFill.style.width = `${pct}%`;
          progressLabel.textContent = `Uploading... ${pct}%`;
        }
      };

      xhr.onload = () => {
        let data = {};
        try {
          data = JSON.parse(xhr.responseText || '{}');
        } catch (err) {
          // ignore
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          window.location.reload();
        } else {
          showStatus('error', data.error || 'Upload failed');
          submitBtn.disabled = false;
          if (labelSpan) labelSpan.textContent = 'Upload';
          else submitBtn.textContent = 'Upload';
          if (progressWrap) progressWrap.classList.remove('show');
        }
      };

      xhr.onerror = () => {
        showStatus('error', 'Network error during upload.');
        submitBtn.disabled = false;
        if (labelSpan) labelSpan.textContent = 'Upload';
        else submitBtn.textContent = 'Upload';
        if (progressWrap) progressWrap.classList.remove('show');
      };

      xhr.send(formData);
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

  // Document Preview Modal (cache-busted per document ID so stale previews never appear)
  document.querySelectorAll('.preview-doc-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const docId = btn.getAttribute('data-doc-id');
      const docName = btn.getAttribute('data-doc-name') || 'Document';
      const mime = (btn.getAttribute('data-doc-mime') || '').toLowerCase();
      const viewUrl = `/api/documents/${docId}/view?v=${Date.now()}`;

      document.getElementById('preview-modal-title').textContent = docName;
      document.getElementById('preview-new-tab').setAttribute('href', `/api/documents/${docId}/view`);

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
      body.innerHTML =
        '<div class="skeleton" style="width:100%; margin-bottom:0.5rem;"></div><div class="skeleton" style="width:75%;"></div>';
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
