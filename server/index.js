import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import express from 'express';
import cors from 'cors';
import apiRouter from './routes/api.js';
import { db } from './services/db.js';
import { getPrimaryLanIpv4, startMdnsResponder } from './services/mdnsResponder.js';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const CLIENT_DIST = path.join(ROOT_DIR, 'client', 'dist');

const app = express();
const PORT = Number(process.env.PORT || 3456);

app.use(cors());
app.use(express.json({ limit: '5mb' }));

app.use('/api', apiRouter);

// Serve built React frontend in production / single-server mode
if (fs.existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res.json({
      service: 'VietVoice Studio API',
      message:
        'Frontend chưa được build. Hãy chạy `npm run build` hoặc mở Vite dev server tại http://localhost:5173.'
    });
  });
}

app.use((err, _req, res, _next) => {
  console.error('[Server Error]', err);
  res.status(500).json({ error: err.message || 'Lỗi máy chủ nội bộ.' });
});

const server = app.listen(PORT, '0.0.0.0', () => {
  const mdns = startMdnsResponder();
  const lanIp = getPrimaryLanIpv4();
  const osHost = os.hostname();
  console.log(`VietVoice Studio server listening on:`);
  if (mdns.hostname) {
    console.log(`  - Ten mien LAN co dinh : http://${mdns.hostname}:${PORT}`);
  }
  console.log(`  - Ten may tinh (.local): http://${osHost}.local:${PORT}`);
  console.log(`  - IP LAN hien tai      : http://${lanIp}:${PORT}`);
  console.log(`  - Localhost            : http://localhost:${PORT}`);

  const shutdown = (exitCode = 0) => {
    mdns.close();
    server.close(() => process.exit(exitCode));
    setTimeout(() => process.exit(exitCode), 1500).unref();
  };
  process.once('SIGINT', () => shutdown(0));
  process.once('SIGTERM', () => shutdown(0));

  // Optional Git auto-pull watcher (enabled by Chay_VietVoice_Studio.bat on server)
  if (process.env.AUTO_GIT_UPDATE === '1' && fs.existsSync(path.join(ROOT_DIR, '.git'))) {
    let checkingUpdate = false;
    const pollMs = Math.max(10000, Number(process.env.AUTO_GIT_UPDATE_MS || 30000));
    const timer = setInterval(async () => {
      if (checkingUpdate) return;
      checkingUpdate = true;
      try {
        await execFileAsync('git', ['fetch', '--quiet'], { cwd: ROOT_DIR, timeout: 15000 });
        const { stdout } = await execFileAsync(
          'git',
          ['rev-list', 'HEAD..@{u}', '--count'],
          { cwd: ROOT_DIR, timeout: 5000 }
        );
        const behindCount = Number(String(stdout || '').trim() || 0);
        if (behindCount <= 0) return;

        // Defer restart if a TTS or FFmpeg render job is actively running
        const activeTts = db
          .prepare(`SELECT COUNT(*) AS c FROM jobs WHERE status IN ('queued', 'processing')`)
          .get()?.c;
        const activeVideo = db
          .prepare(
            `SELECT COUNT(*) AS c FROM video_projects WHERE status IN ('synthesizing', 'rendering')`
          )
          .get()?.c;
        if (Number(activeTts || 0) > 0 || Number(activeVideo || 0) > 0) {
          return;
        }

        console.log(
          `[AutoUpdate] Phat hien ${behindCount} ban cap nhat moi tren GitHub. Dang keo code & khoi dong lai...`
        );
        await execFileAsync('git', ['pull', '--ff-only'], { cwd: ROOT_DIR, timeout: 30000 });
        clearInterval(timer);
        shutdown(42);
      } catch {
        // Ignore transient network/git errors when offline or no upstream configured
      } finally {
        checkingUpdate = false;
      }
    }, pollMs);
    timer.unref();
  }
});
