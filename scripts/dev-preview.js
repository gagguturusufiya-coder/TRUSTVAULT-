const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

// Load .env if present so PORT matches the app's configured port without modifying app code.
try {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
} catch {
  // Ignore if dotenv is unavailable; fallback to process.env.PORT || 3000.
}

const PORT = Number(process.env.PORT) || 3000;
const HEALTH_URL = `http://127.0.0.1:${PORT}/health`;
const LOGIN_URL = `http://localhost:${PORT}/login`;
const MARKER_FILE = path.join(os.tmpdir(), `trustvault-preview-${PORT}.json`);

function checkHealth() {
  return new Promise((resolve) => {
    const req = http.get(HEALTH_URL, { timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function readMarker() {
  try {
    return JSON.parse(fs.readFileSync(MARKER_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function writeMarker(data) {
  try {
    fs.writeFileSync(MARKER_FILE, JSON.stringify({ ...data, openedAt: Date.now() }));
  } catch {
    // Non-fatal if temp dir is read-only.
  }
}

function clearMarker() {
  try {
    if (fs.existsSync(MARKER_FILE)) {
      fs.unlinkSync(MARKER_FILE);
    }
  } catch {
    // Ignore cleanup errors.
  }
}

function openBrowserOnce(force = false) {
  const marker = readMarker();
  const recentlyOpened = marker && Date.now() - (marker.openedAt || 0) < 30 * 60 * 1000;
  if (!force && recentlyOpened) {
    console.log(`[preview] Browser tab already opened for ${LOGIN_URL} — skipping duplicate tab.`);
    return;
  }

  writeMarker({ url: LOGIN_URL });

  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', LOGIN_URL], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [LOGIN_URL], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [LOGIN_URL], { detached: true, stdio: 'ignore' }).unref();
  }
  console.log(`[preview] Opened ${LOGIN_URL} in your default browser.`);
}

async function waitForServer(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await checkHealth()) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function monitorExistingServer() {
  console.log(`[preview] TrustVault is already running on ${LOGIN_URL} — reusing existing server.`);
  openBrowserOnce(false);
  // Keep task alive while the existing server stays healthy so IDE knows preview is active.
  const interval = setInterval(async () => {
    const alive = await checkHealth();
    if (!alive) {
      clearInterval(interval);
      clearMarker();
      console.log('[preview] Existing TrustVault server stopped. Starting a fresh server...');
      startManagedServer();
    }
  }, 5000);
}

function startManagedServer() {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  let shuttingDown = false;

  console.log(`[preview] Starting TrustVault server on port ${PORT}...`);
  const child = spawn(npmCmd, ['start'], {
    cwd: path.join(__dirname, '..'),
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  const cleanup = () => {
    shuttingDown = true;
    clearMarker();
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  };

  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });

  waitForServer().then((ready) => {
    if (ready && !shuttingDown) {
      openBrowserOnce(false);
    } else if (!shuttingDown) {
      console.error(`[preview] Server did not become healthy on ${HEALTH_URL} within 30s.`);
    }
  });

  child.on('exit', (code, signal) => {
    clearMarker();
    if (shuttingDown || signal === 'SIGINT' || signal === 'SIGTERM') {
      process.exit(0);
    }
    console.error(`[preview] TrustVault server stopped unexpectedly (code=${code}, signal=${signal}).`);
    if (process.stdin.isTTY) {
      console.log('[preview] Press Enter to restart the server, or Ctrl+C to exit.');
      process.stdin.resume();
      process.stdin.once('data', () => {
        startManagedServer();
      });
    } else {
      process.exit(code || 1);
    }
  });
}

(async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--open-only')) {
    openBrowserOnce(true);
    return;
  }

  const alreadyRunning = await checkHealth();
  if (alreadyRunning) {
    await monitorExistingServer();
  } else {
    startManagedServer();
  }
})();
