(function () {
  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.getAttribute('content') : '';
  }

  function showError(message) {
    const box = document.getElementById('auth-error');
    if (!box) return;
    box.textContent = message || 'Authentication failed';
    box.classList.add('show');
  }

  document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-toggle-password');
      const input = document.getElementById(targetId);
      if (!input) return;
      const isHidden = input.type === 'password';
      input.type = isHidden ? 'text' : 'password';
      if (btn.getAttribute('data-icon-toggle') === 'true') {
        btn.classList.toggle('is-visible', isHidden);
      } else {
        btn.textContent = isHidden ? 'Hide' : 'Show';
      }
      btn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
    });
  });

  // Remember Me email persistence
  const rememberCheckbox = document.getElementById('remember-me');
  const loginEmailInput = document.getElementById('email');
  if (rememberCheckbox && loginEmailInput && window.localStorage) {
    const savedEmail = window.localStorage.getItem('tv_remembered_email');
    if (savedEmail) {
      loginEmailInput.value = savedEmail;
      rememberCheckbox.checked = true;
    }
  }

  // Expand/collapse Demo Accounts panel and click-to-autofill credentials
  const demoPanel = document.getElementById('demo-panel');
  const demoToggle = document.getElementById('demo-panel-toggle');
  if (demoPanel && demoToggle) {
    demoToggle.addEventListener('click', () => {
      const isCollapsed = demoPanel.classList.toggle('collapsed');
      demoToggle.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
    });
  }

  document.querySelectorAll('.demo-account-row').forEach((row) => {
    row.addEventListener('click', () => {
      const emailInput = document.getElementById('email');
      const passwordInput = document.getElementById('password');
      const submitBtn = document.getElementById('login-submit');
      if (emailInput) emailInput.value = row.getAttribute('data-demo-email') || '';
      if (passwordInput) passwordInput.value = row.getAttribute('data-demo-password') || '';
      if (submitBtn) submitBtn.focus();
    });
  });

  // Lightweight feedback when tapping Continue with Google so mobile users know navigation started.
  document.querySelectorAll('a[href="/api/auth/google"]').forEach((link) => {
    link.addEventListener('click', () => {
      link.style.pointerEvents = 'none';
      link.style.opacity = '0.75';
      const label = link.querySelector('span');
      if (label) {
        label.textContent = 'Redirecting to Google...';
      }
    });
  });

  // Sign In / Sign Up Tab Switching on /login
  const signinPanel = document.getElementById('signin-panel');
  const signupPanel = document.getElementById('signup-panel');
  const tabButtons = document.querySelectorAll('.auth-tab[data-auth-tab]');

  function switchAuthTab(mode) {
    if (!signinPanel || !signupPanel) return;
    const isSignup = mode === 'signup';
    signinPanel.classList.toggle('hidden', isSignup);
    signupPanel.classList.toggle('hidden', !isSignup);
    tabButtons.forEach((btn) => {
      const active = btn.getAttribute('data-auth-tab') === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    const errBox = document.getElementById('auth-error');
    if (errBox) errBox.classList.remove('show');
  }

  document.querySelectorAll('[data-auth-tab]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (!signinPanel || !signupPanel) return;
      e.preventDefault();
      switchAuthTab(el.getAttribute('data-auth-tab'));
    });
  });

  function setBtnLabel(btn, text) {
    const span = btn.querySelector('span');
    if (span) {
      span.textContent = text;
    } else {
      btn.textContent = text;
    }
  }

  const loginForm = document.getElementById('login-form');
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('login-submit');
      const email = document.getElementById('email').value.trim();
      const password = document.getElementById('password').value;

      if (!email || !email.includes('@')) {
        showError('Please enter a valid email address.');
        return;
      }
      if (!password) {
        showError('Please enter your password.');
        return;
      }

      btn.disabled = true;
      setBtnLabel(btn, 'Signing in...');

      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': getCsrfToken(),
          },
          body: JSON.stringify({ email, password }),
        });

        const data = await res.json();
        if (!res.ok) {
          showError(data.error || 'Invalid email or password');
          btn.disabled = false;
          setBtnLabel(btn, 'Sign In');
          return;
        }

        if (rememberCheckbox && window.localStorage) {
          if (rememberCheckbox.checked) {
            window.localStorage.setItem('tv_remembered_email', email);
          } else {
            window.localStorage.removeItem('tv_remembered_email');
          }
        }

        window.location.href = '/dashboard';
      } catch (err) {
        showError('Network error. Please try again.');
        btn.disabled = false;
        setBtnLabel(btn, 'Sign In');
      }
    });
  }

  const signupForm = document.getElementById('signup-form');
  if (signupForm) {
    signupForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('signup-submit');
      const username = (signupForm.querySelector('[name="username"]')?.value || '').trim();
      const email = (signupForm.querySelector('[name="email"]')?.value || '').trim();
      const password = signupForm.querySelector('[name="password"]')?.value || '';

      if (username.length < 2) {
        showError('Username must be at least 2 characters long.');
        return;
      }
      if (!email || !email.includes('@')) {
        showError('Please enter a valid email address.');
        return;
      }
      if (password.length < 8) {
        showError('Password must be at least 8 characters long.');
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Creating account...';

      try {
        const res = await fetch('/api/auth/signup', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': getCsrfToken(),
          },
          body: JSON.stringify({ username, email, password }),
        });

        const data = await res.json();
        if (!res.ok) {
          showError(data.error || 'Signup failed');
          btn.disabled = false;
          btn.textContent = 'Create Account';
          return;
        }

        window.location.href = '/dashboard';
      } catch (err) {
        showError('Network error. Please try again.');
        btn.disabled = false;
        btn.textContent = 'Create Account';
      }
    });
  }

  // Forgot Password & Reset Password Modals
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

  const forgotTrigger = document.getElementById('forgot-password-trigger');
  const forgotForm = document.getElementById('forgot-password-form');
  const forgotErr = document.getElementById('forgot-error');
  const forgotOk = document.getElementById('forgot-success');

  if (forgotTrigger) {
    forgotTrigger.addEventListener('click', () => {
      if (forgotErr) forgotErr.classList.remove('show');
      if (forgotOk) forgotOk.classList.remove('show');
      const loginEmail = document.getElementById('email');
      const forgotEmail = document.getElementById('forgot-email');
      if (loginEmail && forgotEmail && loginEmail.value.trim()) {
        forgotEmail.value = loginEmail.value.trim();
      }
      openModal('forgot-password-modal');
    });
  }

  if (forgotForm) {
    forgotForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = (document.getElementById('forgot-email').value || '').trim();
      const btn = document.getElementById('forgot-submit-btn');
      if (forgotErr) forgotErr.classList.remove('show');
      if (forgotOk) forgotOk.classList.remove('show');

      if (!email || !email.includes('@')) {
        forgotErr.textContent = 'Please enter a valid registered email address.';
        forgotErr.classList.add('show');
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Sending...';
      try {
        const res = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': getCsrfToken(),
          },
          body: JSON.stringify({ email }),
        });
        const data = await res.json();
        if (!res.ok) {
          forgotErr.textContent = data.error || 'Unable to process password reset.';
          forgotErr.classList.add('show');
        } else {
          forgotOk.textContent = data.message;
          if (data.resetUrl) {
            const link = document.createElement('a');
            link.href = data.resetUrl;
            link.textContent = ' Open Password Reset Form';
            link.style.fontWeight = '700';
            link.style.display = 'inline-block';
            link.style.marginLeft = '0.35rem';
            forgotOk.appendChild(link);
          }
          forgotOk.classList.add('show');
        }
      } catch {
        forgotErr.textContent = 'Network error. Please try again.';
        forgotErr.classList.add('show');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Send Reset Link';
      }
    });
  }

  const resetForm = document.getElementById('reset-password-form');
  const resetErr = document.getElementById('reset-error');
  const resetOk = document.getElementById('reset-success');
  const params = new URLSearchParams(window.location.search);
  const resetTokenParam = params.get('resetToken');
  if (resetTokenParam && document.getElementById('reset-token-input')) {
    document.getElementById('reset-token-input').value = resetTokenParam;
    openModal('reset-password-modal');
  }

  if (resetForm) {
    resetForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const token = document.getElementById('reset-token-input').value;
      const newPassword = document.getElementById('reset-new-password').value;
      const confirmPassword = document.getElementById('reset-confirm-password').value;
      const btn = document.getElementById('reset-submit-btn');
      if (resetErr) resetErr.classList.remove('show');
      if (resetOk) resetOk.classList.remove('show');

      if (newPassword.length < 8) {
        resetErr.textContent = 'New password must be at least 8 characters long.';
        resetErr.classList.add('show');
        return;
      }
      if (newPassword !== confirmPassword) {
        resetErr.textContent = 'Passwords do not match.';
        resetErr.classList.add('show');
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Updating...';
      try {
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': getCsrfToken(),
          },
          body: JSON.stringify({ token, newPassword }),
        });
        const data = await res.json();
        if (!res.ok) {
          resetErr.textContent = data.error || 'Failed to reset password.';
          resetErr.classList.add('show');
        } else {
          resetOk.textContent = data.message || 'Password updated. You can now sign in.';
          resetOk.classList.add('show');
          window.history.replaceState({}, '', '/login');
          window.setTimeout(() => closeModal('reset-password-modal'), 1800);
        }
      } catch {
        resetErr.textContent = 'Network error. Please try again.';
        resetErr.classList.add('show');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Update Password';
      }
    });
  }
})();
