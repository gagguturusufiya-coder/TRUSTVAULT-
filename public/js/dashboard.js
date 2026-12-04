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

  // Logout button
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

  // Upload form (client-side size check + server-side validation)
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

        const res = await fetch('/api/docs', {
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

  // Share forms
  document.querySelectorAll('.share-form').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const docId = form.getAttribute('data-doc-id');
      const identifier = form.querySelector('input[name="identifier"]').value.trim();
      const permission = form.querySelector('select[name="permission"]').value;
      const btn = form.querySelector('button[type="submit"]');

      if (!identifier) return;
      btn.disabled = true;

      try {
        const res = await fetch(`/api/docs/${docId}/share`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': getCsrfToken(),
          },
          body: JSON.stringify({ identifier, permission }),
        });

        const data = await res.json();
        if (!res.ok) {
          showStatus('error', data.error || 'Failed to share document');
          btn.disabled = false;
          return;
        }

        window.location.reload();
      } catch (err) {
        showStatus('error', 'Network error while sharing.');
        btn.disabled = false;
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
        const res = await fetch(`/api/docs/${docId}/share/${userId}`, {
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
        const res = await fetch(`/api/docs/${docId}`, {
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
