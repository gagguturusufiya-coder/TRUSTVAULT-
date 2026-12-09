(function () {
  const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB
  const ALLOWED_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.getAttribute('content') : '';
  }

  function showStatus(type, message) {
    const errBox = document.getElementById('profile-error');
    const okBox = document.getElementById('profile-success');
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
  }

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal(btn.getAttribute('data-close-modal'));
    });
  });

  // Edit Profile Modal
  const editBtn = document.getElementById('edit-profile-btn');
  const editForm = document.getElementById('edit-profile-form');
  const editError = document.getElementById('edit-profile-error');

  if (editBtn) {
    editBtn.addEventListener('click', () => {
      if (editError) editError.classList.remove('show');
      openModal('edit-profile-modal');
    });
  }

  if (editForm) {
    editForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nameInput = document.getElementById('edit-full-name');
      const usernameInput = document.getElementById('edit-username');
      const saveBtn = document.getElementById('save-profile-btn');

      const name = nameInput.value.trim();
      const username = usernameInput.value.trim().toLowerCase();

      if (name.length < 2) {
        editError.textContent = 'Full name must be at least 2 characters.';
        editError.classList.add('show');
        return;
      }
      if (!/^[a-zA-Z0-9_-]{2,50}$/.test(username)) {
        editError.textContent = 'Username must be 2–50 characters (letters, numbers, - and _).';
        editError.classList.add('show');
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      editError.classList.remove('show');

      try {
        const res = await fetch('/api/profile', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': getCsrfToken(),
          },
          body: JSON.stringify({ name, username }),
        });

        const data = await res.json();
        if (!res.ok) {
          editError.textContent = data.error || 'Failed to update profile';
          editError.classList.add('show');
          saveBtn.disabled = false;
          saveBtn.textContent = 'Save Changes';
          return;
        }

        // Update displayed values immediately and close modal
        document.getElementById('profile-header-name').textContent = data.user.name;
        document.getElementById('profile-header-username').textContent = data.user.username;
        document.getElementById('info-full-name').textContent = data.user.name;
        document.getElementById('info-username').textContent = data.user.username;

        closeModal('edit-profile-modal');
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Changes';
        showStatus('success', 'Profile updated successfully.');
      } catch (err) {
        editError.textContent = 'Network error while saving profile.';
        editError.classList.add('show');
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Changes';
      }
    });
  }

  // Change Password Modal
  const changePwdBtn = document.getElementById('change-password-btn');
  const changePwdForm = document.getElementById('change-password-form');
  const changePwdErr = document.getElementById('change-password-error');

  if (changePwdBtn) {
    changePwdBtn.addEventListener('click', () => {
      if (changePwdErr) changePwdErr.classList.remove('show');
      if (changePwdForm) changePwdForm.reset();
      openModal('change-password-modal');
    });
  }

  if (changePwdForm) {
    changePwdForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPassword = document.getElementById('current-password').value;
      const newPassword = document.getElementById('new-password').value;
      const confirmPassword = document.getElementById('confirm-new-password').value;
      const savePwdBtn = document.getElementById('save-password-btn');

      if (changePwdErr) changePwdErr.classList.remove('show');

      if (newPassword.length < 8) {
        changePwdErr.textContent = 'New password must be at least 8 characters long.';
        changePwdErr.classList.add('show');
        return;
      }
      if (newPassword !== confirmPassword) {
        changePwdErr.textContent = 'New passwords do not match.';
        changePwdErr.classList.add('show');
        return;
      }

      savePwdBtn.disabled = true;
      savePwdBtn.textContent = 'Updating...';

      try {
        const res = await fetch('/api/profile/password', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': getCsrfToken(),
          },
          body: JSON.stringify({ currentPassword, newPassword }),
        });

        const data = await res.json();
        if (!res.ok) {
          changePwdErr.textContent = data.error || 'Failed to update password.';
          changePwdErr.classList.add('show');
          savePwdBtn.disabled = false;
          savePwdBtn.textContent = 'Update Password';
          return;
        }

        closeModal('change-password-modal');
        savePwdBtn.disabled = false;
        savePwdBtn.textContent = 'Update Password';
        showStatus('success', data.message || 'Password updated successfully.');
      } catch (err) {
        changePwdErr.textContent = 'Network error while updating password.';
        changePwdErr.classList.add('show');
        savePwdBtn.disabled = false;
        savePwdBtn.textContent = 'Update Password';
      }
    });
  }

  // Native File Explorer trigger for Change Photo / Avatar click
  const fileInput = document.getElementById('avatar-file-input');
  const changePhotoBtn = document.getElementById('change-photo-btn');
  const avatarTriggerBtn = document.getElementById('avatar-trigger-btn');
  const previewImg = document.getElementById('avatar-preview-img');
  const fileMeta = document.getElementById('avatar-file-meta');
  const confirmAvatarBtn = document.getElementById('confirm-avatar-btn');
  const avatarModalError = document.getElementById('avatar-modal-error');
  const progressWrap = document.getElementById('avatar-progress-wrap');
  const progressFill = document.getElementById('avatar-progress-fill');
  const progressLabel = document.getElementById('avatar-progress-label');

  let pendingFile = null;
  let previewObjectUrl = null;

  function triggerNativeFilePicker() {
    if (fileInput) {
      fileInput.value = '';
      fileInput.click();
    }
  }

  if (changePhotoBtn) changePhotoBtn.addEventListener('click', triggerNativeFilePicker);
  if (avatarTriggerBtn) avatarTriggerBtn.addEventListener('click', triggerNativeFilePicker);

  if (fileInput) {
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0] ? fileInput.files[0] : null;
      if (!file) return;

      if (!ALLOWED_MIMES.has(file.type)) {
        showStatus('error', 'Unsupported image format. Please choose PNG, JPG, JPEG, or WEBP.');
        return;
      }
      if (file.size > MAX_AVATAR_BYTES) {
        showStatus('error', 'Image exceeds maximum allowed size (5 MB).');
        return;
      }

      if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
      }
      pendingFile = file;
      previewObjectUrl = URL.createObjectURL(file);
      previewImg.src = previewObjectUrl;
      fileMeta.textContent = `${file.name} (${Math.ceil(file.size / 1024)} KB)`;
      avatarModalError.classList.remove('show');
      if (progressWrap) progressWrap.classList.remove('show');
      openModal('avatar-modal');
    });
  }

  if (confirmAvatarBtn) {
    confirmAvatarBtn.addEventListener('click', () => {
      if (!pendingFile) return;

      confirmAvatarBtn.disabled = true;
      confirmAvatarBtn.textContent = 'Uploading...';
      avatarModalError.classList.remove('show');
      if (progressWrap) progressWrap.classList.add('show');

      const formData = new FormData();
      formData.append('avatar', pendingFile);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/profile/avatar', true);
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
          const cacheBustedUrl = `/api/profile/avatar?v=${Date.now()}`;
          const existingImg = document.getElementById('profile-avatar-img');
          const initialsSpan = document.getElementById('profile-avatar-initials');

          if (existingImg) {
            existingImg.src = cacheBustedUrl;
          } else if (initialsSpan && avatarTriggerBtn) {
            const newImg = document.createElement('img');
            newImg.id = 'profile-avatar-img';
            newImg.src = cacheBustedUrl;
            newImg.alt = 'Profile photo';
            newImg.className = 'avatar-circle avatar-xl avatar-img';
            initialsSpan.replaceWith(newImg);
          }

          document.querySelectorAll('.topbar-avatar-img').forEach((img) => {
            img.src = cacheBustedUrl;
          });

          closeModal('avatar-modal');
          confirmAvatarBtn.disabled = false;
          confirmAvatarBtn.textContent = 'Upload Photo';
          showStatus('success', 'Profile photo updated.');
        } else {
          avatarModalError.textContent = data.error || 'Failed to upload photo';
          avatarModalError.classList.add('show');
          confirmAvatarBtn.disabled = false;
          confirmAvatarBtn.textContent = 'Upload Photo';
          if (progressWrap) progressWrap.classList.remove('show');
        }
      };

      xhr.onerror = () => {
        avatarModalError.textContent = 'Network error during photo upload.';
        avatarModalError.classList.add('show');
        confirmAvatarBtn.disabled = false;
        confirmAvatarBtn.textContent = 'Upload Photo';
        if (progressWrap) progressWrap.classList.remove('show');
      };

      xhr.send(formData);
    });
  }
})();
