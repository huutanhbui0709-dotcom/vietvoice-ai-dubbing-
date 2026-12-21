import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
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

const COMPRESSIBLE_RE =
  /^(text\/|application\/json|application\/javascript|application\/xml|image\/svg\+xml)/i;

// Zero-dependency gzip compression for JSON & static text assets (skips SSE, Range & binary media)
app.use((req, res, next) => {
  if (req.method === 'HEAD' || !/\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))) {
    return next();
  }
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  let decided = false;
  let gzip = null;
  let endCb = null;
  let pausedBySocket = false;

  const onSocketDrain = () => {
    if (pausedBySocket && gzip) {
      pausedBySocket = false;
      gzip.resume();
    }
  };
  res.on('drain', onSocketDrain);
  res.on('close', () => {
    if (gzip) {
      gzip.destroy();
      gzip = null;
    }
  });

  const decide = () => {
    if (decided) return;
    decided = true;
    const ct = String(res.getHeader('Content-Type') || '');
    const status = res.statusCode || 200;
    const shouldCompress =
      status !== 204 &&
      status !== 304 &&
      !res.getHeader('Content-Encoding') &&
      !res.getHeader('Content-Range') &&
      !/text\/event-stream/i.test(ct) &&
      COMPRESSIBLE_RE.test(ct);

    if (!shouldCompress) return;

    const cl = Number(res.getHeader('Content-Length') || 0);
    if (cl > 0 && cl < 512) return;

    res.removeHeader('Content-Length');
    res.setHeader('Content-Encoding', 'gzip');
    res.vary?.('Accept-Encoding');
    gzip = zlib.createGzip({ level: 4 });
    gzip.on('data', (buf) => {
      if (!origWrite(buf)) {
        pausedBySocket = true;
        gzip?.pause();
      }
    });
    gzip.on('drain', () => {
      if (!pausedBySocket) res.emit('drain');
    });
    gzip.on('end', () => origEnd(endCb || undefined));
    gzip.on('error', () => {
      try {
        origEnd(endCb || undefined);
      } catch {}
    });
  };

  res.write = (chunk, encoding, cb) => {
    decide();
    if (gzip) return gzip.write(chunk, encoding, cb);
    return origWrite(chunk, encoding, cb);
  };

  res.end = (chunk, encoding, cb) => {
    if (typeof chunk === 'function') {
      endCb = chunk;
    } else if (typeof encoding === 'function') {
      endCb = encoding;
    } else if (typeof cb === 'function') {
      endCb = cb;
    }
    if (
      !decided &&
      chunk &&
      typeof chunk !== 'function' &&
      !res.getHeader('Content-Length') &&
      Buffer.byteLength(chunk) < 512
    ) {
      decided = true;
      return origEnd(chunk, encoding, cb);
    }
    decide();
    if (gzip) {
      if (typeof chunk === 'function' || chunk === undefined) return gzip.end();
      if (typeof encoding === 'function') return gzip.end(chunk);
      return gzip.end(chunk, encoding);
    }
    return origEnd(chunk, encoding, cb);
  };

  next();
});

app.use(cors());
app.use(express.json({ limit: '5mb' }));

app.use('/api', apiRouter);

// Serve built React frontend in production / single-server mode
if (fs.existsSync(CLIENT_DIST)) {
  app.use(
    express.static(CLIENT_DIST, {
      etag: true,
      lastModified: true,
      setHeaders: (res, filePath) => {
        if (/[\\/]assets[\\/]/.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      }
    })
  );
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.setHeader('Cache-Control', 'no-cache');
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
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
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
