import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_DICTIONARY,
  DEFAULT_TEXT_MODELS,
  DEFAULT_TTS_MODELS
} from '../config/defaults.js';
import { decodeMulterFilename } from './filenameUtils.js';

const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const CACHE_DIR = path.join(DATA_DIR, 'cache');
export const OUTPUTS_DIR = path.join(DATA_DIR, 'outputs');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

for (const dir of [DATA_DIR, CACHE_DIR, OUTPUTS_DIR, UPLOADS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'vietvoice.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA temp_store = MEMORY;
  PRAGMA cache_size = -16000;

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS dictionary_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    term TEXT NOT NULL,
    replacement TEXT NOT NULL,
    is_regex INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    note TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL DEFAULT '',
    is_shared INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL,
    created_by TEXT NOT NULL DEFAULT 'Thành viên nội bộ',
    status TEXT NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0,
    total_chunks INTEGER NOT NULL DEFAULT 0,
    completed_chunks INTEGER NOT NULL DEFAULT 0,
    cache_hits INTEGER NOT NULL DEFAULT 0,
    voice_id TEXT NOT NULL,
    style_id TEXT NOT NULL,
    speed REAL NOT NULL DEFAULT 1.0,
    pause_ms INTEGER NOT NULL DEFAULT 250,
    paragraph_pause_ms INTEGER NOT NULL DEFAULT 550,
    bitrate TEXT NOT NULL DEFAULT '192k',
    normalize_audio INTEGER NOT NULL DEFAULT 1,
    routing_strategy TEXT NOT NULL DEFAULT 'auto',
    raw_text TEXT NOT NULL,
    normalized_text TEXT NOT NULL,
    chunks_json TEXT NOT NULL DEFAULT '[]',
    model_used TEXT DEFAULT '',
    fallback_trace_json TEXT NOT NULL DEFAULT '[]',
    output_mp3 TEXT DEFAULT '',
    output_zip TEXT DEFAULT '',
    duration_sec REAL DEFAULT 0,
    file_size_bytes INTEGER DEFAULT 0,
    char_count INTEGER NOT NULL DEFAULT 0,
    error_message TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chunk_cache (
    cache_key TEXT PRIMARY KEY,
    file_path TEXT NOT NULL,
    model_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    duration_sec REAL DEFAULT 0,
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS router_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    task_type TEXT NOT NULL,
    key_label TEXT NOT NULL,
    model_id TEXT NOT NULL,
    status TEXT NOT NULL,
    http_status INTEGER DEFAULT 0,
    latency_ms INTEGER DEFAULT 0,
    message TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    pin_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS video_projects (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL DEFAULT '',
    is_shared INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL,
    created_by TEXT NOT NULL DEFAULT 'Thành viên nội bộ',
    status TEXT NOT NULL DEFAULT 'draft',
    progress INTEGER NOT NULL DEFAULT 0,
    stage_message TEXT DEFAULT '',
    source_video_path TEXT DEFAULT '',
    source_video_name TEXT DEFAULT '',
    video_duration_sec REAL DEFAULT 0,
    video_width INTEGER DEFAULT 0,
    video_height INTEGER DEFAULT 0,
    video_fps REAL DEFAULT 0,
    has_audio INTEGER DEFAULT 0,
    bgm_path TEXT DEFAULT '',
    bgm_name TEXT DEFAULT '',
    raw_script TEXT DEFAULT '',
    segments_json TEXT NOT NULL DEFAULT '[]',
    stickers_json TEXT NOT NULL DEFAULT '[]',
    editor_config_json TEXT NOT NULL DEFAULT '{}',
    locked_model_id TEXT DEFAULT '',
    master_voice_wav TEXT DEFAULT '',
    master_voice_mp3 TEXT DEFAULT '',
    master_voice_dirty INTEGER NOT NULL DEFAULT 0,
    output_mp4 TEXT DEFAULT '',
    output_srt TEXT DEFAULT '',
    output_size_bytes INTEGER DEFAULT 0,
    error_message TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_video_projects_ws_updated ON video_projects(workspace_id, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_video_projects_shared_updated ON video_projects(is_shared, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_jobs_ws_created ON jobs(workspace_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_jobs_shared_created ON jobs(is_shared, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_router_logs_ts ON router_logs(timestamp DESC);
`);

// Safe migration for existing databases
const vpCols = db.prepare('PRAGMA table_info(video_projects)').all();
if (!vpCols.some((c) => c.name === 'stickers_json')) {
  db.exec(`ALTER TABLE video_projects ADD COLUMN stickers_json TEXT NOT NULL DEFAULT '[]';`);
}
if (!vpCols.some((c) => c.name === 'workspace_id')) {
  db.exec(`ALTER TABLE video_projects ADD COLUMN workspace_id TEXT NOT NULL DEFAULT '';`);
}
if (!vpCols.some((c) => c.name === 'is_shared')) {
  db.exec(`ALTER TABLE video_projects ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0;`);
}
if (!vpCols.some((c) => c.name === 'master_voice_dirty')) {
  db.exec(`ALTER TABLE video_projects ADD COLUMN master_voice_dirty INTEGER NOT NULL DEFAULT 0;`);
}
const jobCols = db.prepare('PRAGMA table_info(jobs)').all();
if (!jobCols.some((c) => c.name === 'workspace_id')) {
  db.exec(`ALTER TABLE jobs ADD COLUMN workspace_id TEXT NOT NULL DEFAULT '';`);
}
if (!jobCols.some((c) => c.name === 'is_shared')) {
  db.exec(`ALTER TABLE jobs ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0;`);
}

function nowIso() {
  return new Date().toISOString();
}

function getMemberTokenSecret() {
  let secret = getSetting('member_token_secret', '');
  if (!secret || typeof secret !== 'string') {
    secret = crypto.randomBytes(32).toString('hex');
    setSetting('member_token_secret', secret);
  }
  return secret;
}

const USERNAME_RE = /^[a-zA-Z0-9._-]{2,32}$/;

export function normalizeMemberUsername(name) {
  return String(name || '').trim().toLowerCase();
}

function hashMemberPin(username, pin) {
  return crypto
    .createHash('sha256')
    .update(`vv_pin_v1:${username}:${String(pin || '')}`)
    .digest('hex');
}

export function signMemberToken(memberId) {
  const sig = crypto
    .createHmac('sha256', getMemberTokenSecret())
    .update(String(memberId))
    .digest('base64url');
  return `${memberId}.${sig}`;
}

export function verifyMemberToken(token) {
  const raw = String(token || '').trim();
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const memberId = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!memberId || !sig) return null;
  const expected = crypto
    .createHmac('sha256', getMemberTokenSecret())
    .update(memberId)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const row = db
    .prepare('SELECT id, username, display_name FROM members WHERE id = ?')
    .get(memberId);
  if (!row) return null;
  return { id: row.id, username: row.username, displayName: row.display_name };
}

const REQ_MEMBER_CACHE = Symbol('vv_req_member');

export function getRequestMember(req) {
  if (req && Object.prototype.hasOwnProperty.call(req, REQ_MEMBER_CACHE)) {
    return req[REQ_MEMBER_CACHE];
  }
  const token = String(req?.headers?.['x-member-token'] || req?.query?.mt || '').trim();
  const resolved = token ? verifyMemberToken(token) : null;
  if (req && typeof req === 'object') {
    req[REQ_MEMBER_CACHE] = resolved;
  }
  return resolved;
}

export function loginOrRegisterMember({ name, pin, legacyWorkspaceId = '' }) {
  const rawName = String(name || '').trim();
  const rawPin = String(pin || '').trim();

  if (!USERNAME_RE.test(rawName)) {
    throw new Error(
      'Tài khoản phải viết liền không dấu, không khoảng trắng (chỉ gồm a-z, 0-9, ., _, - và từ 2–32 ký tự).'
    );
  }
  const username = normalizeMemberUsername(rawName);
  const displayName = username;
  if (rawPin.length < 4 || rawPin.length > 32) {
    throw new Error('Mã PIN cần từ 4 đến 32 ký tự.');
  }

  const pinHash = hashMemberPin(username, rawPin);
  let row = db.prepare('SELECT * FROM members WHERE username = ?').get(username);
  let created = false;

  if (row) {
    const a = Buffer.from(row.pin_hash);
    const b = Buffer.from(pinHash);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new Error('Tên này đã tồn tại và mã PIN chưa đúng. Vui lòng nhập đúng PIN của bạn hoặc chọn tên khác.');
    }
  } else {
    const id = `usr_${crypto.randomUUID()}`;
    db.prepare(
      'INSERT INTO members (id, username, display_name, pin_hash, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, username, displayName, pinHash, nowIso());
    row = { id, username, display_name: displayName };
    created = true;
  }

  // Migrate ONLY items created by this exact browser's previous anonymous ws_* ID (never touches other machines)
  const legacyWid = String(legacyWorkspaceId || '').trim();
  if (legacyWid && legacyWid.startsWith('ws_')) {
    db.prepare(
      "UPDATE video_projects SET workspace_id = ?, created_by = CASE WHEN created_by = 'Thành viên nội bộ' THEN ? ELSE created_by END WHERE workspace_id = ?"
    ).run(row.id, row.display_name, legacyWid);
    db.prepare(
      "UPDATE jobs SET workspace_id = ?, created_by = CASE WHEN created_by = 'Thành viên nội bộ' THEN ? ELSE created_by END WHERE workspace_id = ?"
    ).run(row.id, row.display_name, legacyWid);
  }

  return {
    created,
    member: {
      id: row.id,
      username: row.username,
      displayName: row.display_name
    },
    token: signMemberToken(row.id)
  };
}

export function getRequestWorkspaceId(req) {
  const member = getRequestMember(req);
  if (member) return member.id;
  return String(req?.headers?.['x-workspace-id'] || req?.query?.wid || '')
    .trim()
    .slice(0, 80);
}

export function isWorkspaceOwner(rowOrWorkspaceId, req, { allowShared = true } = {}) {
  const rowWorkspaceId =
    typeof rowOrWorkspaceId === 'object' && rowOrWorkspaceId !== null
      ? rowOrWorkspaceId.workspace_id
      : rowOrWorkspaceId;
  const isShared =
    typeof rowOrWorkspaceId === 'object' && rowOrWorkspaceId !== null
      ? Number(rowOrWorkspaceId.is_shared || 0) === 1
      : false;
  if (allowShared && isShared) return true;
  const wid = getRequestWorkspaceId(req);
  if (!wid || !rowWorkspaceId) return false;
  return rowWorkspaceId === wid;
}

export function canManageWorkspaceItem(rowOrWorkspaceId, req) {
  return isWorkspaceOwner(rowOrWorkspaceId, req, { allowShared: false });
}

const settingsCache = new Map();

export function getSetting(key, fallback = null) {
  if (settingsCache.has(key)) {
    const cached = settingsCache.get(key);
    if (cached === undefined) return fallback;
    return typeof cached === 'object' && cached !== null ? structuredClone(cached) : cached;
  }
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) {
    settingsCache.set(key, undefined);
    return fallback;
  }
  try {
    const parsed = JSON.parse(row.value);
    settingsCache.set(key, parsed);
    return typeof parsed === 'object' && parsed !== null ? structuredClone(parsed) : parsed;
  } catch {
    return fallback;
  }
}

export function setSetting(key, value) {
  db.prepare(`
    INSERT INTO settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = excluded.updated_at
  `).run(key, JSON.stringify(value), nowIso());
  settingsCache.set(
    key,
    typeof value === 'object' && value !== null ? structuredClone(value) : value
  );
}

function seedDefaults() {
  const existingModels = getSetting('tts_models');
  if (!existingModels) {
    setSetting('tts_models', DEFAULT_TTS_MODELS);
  } else if (Array.isArray(existingModels) && !existingModels.some((m) => m.id === 'edge:Edge-Neural')) {
    const edgeDefault = DEFAULT_TTS_MODELS.find((m) => m.id === 'edge:Edge-Neural');
    if (edgeDefault) {
      setSetting('tts_models', [...existingModels, edgeDefault]);
    }
  }
  if (!getSetting('text_models')) {
    setSetting('text_models', DEFAULT_TEXT_MODELS);
  }
  if (!getSetting('routing_strategy')) {
    setSetting('routing_strategy', 'auto');
  }
  if (!getSetting('discovered_models')) {
    setSetting('discovered_models', { gemini: [], cloudVoices: [], lastProbedAt: null });
  }

  const dictCount = db.prepare('SELECT COUNT(*) AS cnt FROM dictionary_entries').get().cnt;
  if (dictCount === 0) {
    const stmt = db.prepare(`
      INSERT INTO dictionary_entries (term, replacement, is_regex, enabled, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const item of DEFAULT_DICTIONARY) {
      stmt.run(item.term, item.replacement, item.is_regex, item.enabled, item.note, nowIso());
    }
  }

  // Seed API keys from .env if none exist yet in DB
  const existingKeys = getSetting('api_keys', []);
  const envRaw = [
    process.env.GOOGLE_API_KEYS || '',
    process.env.GEMINI_API_KEY || '',
    process.env.GOOGLE_CLOUD_TTS_API_KEY || ''
  ]
    .join(',')
    .split(/[\n,;]+/)
    .map((k) => k.trim())
    .filter(Boolean);

  if (envRaw.length > 0) {
    const uniqueEnv = [...new Set(envRaw)];
    const merged = [...existingKeys];
    let changed = false;
    uniqueEnv.forEach((rawKey, idx) => {
      if (!merged.some((k) => k.key === rawKey)) {
        merged.push({
          id: crypto.randomUUID(),
          label: `Env Key #${idx + 1}`,
          key: rawKey,
          enabled: true,
          source: 'env',
          addedAt: nowIso()
        });
        changed = true;
      }
    });
    if (changed || !getSetting('api_keys')) {
      setSetting('api_keys', merged);
    }
  } else if (!getSetting('api_keys')) {
    setSetting('api_keys', []);
  }

  // Repair any existing video_projects titles/filenames affected by Multer latin1 decoding
  // and auto-relink absolute paths when data/ is copied from another server machine/folder.
  const relink = (filePath, targetDir) => {
    if (!filePath || typeof filePath !== 'string') return filePath || '';
    if (fs.existsSync(filePath)) return filePath;
    const base = filePath.split(/[\\/]/).pop();
    if (!base) return filePath;
    const candidate = path.join(targetDir, base);
    return fs.existsSync(candidate) ? candidate : filePath;
  };

  const vRows = db
    .prepare(
      `SELECT id, title, source_video_name, bgm_name,
              source_video_path, bgm_path,
              master_voice_wav, master_voice_mp3, output_mp4, output_srt
       FROM video_projects`
    )
    .all();
  const fixStmt = db.prepare(
    `UPDATE video_projects
     SET title = ?, source_video_name = ?, bgm_name = ?,
         source_video_path = ?, bgm_path = ?,
         master_voice_wav = ?, master_voice_mp3 = ?, output_mp4 = ?, output_srt = ?
     WHERE id = ?`
  );
  for (const r of vRows) {
    const fixedTitle = decodeMulterFilename(r.title);
    const fixedSrc = decodeMulterFilename(r.source_video_name);
    const fixedBgm = decodeMulterFilename(r.bgm_name);
    const fixedSrcPath = relink(r.source_video_path, UPLOADS_DIR);
    const fixedBgmPath = relink(r.bgm_path, UPLOADS_DIR);
    const fixedVoiceWav = relink(r.master_voice_wav, OUTPUTS_DIR);
    const fixedVoiceMp3 = relink(r.master_voice_mp3, OUTPUTS_DIR);
    const fixedOutMp4 = relink(r.output_mp4, OUTPUTS_DIR);
    const fixedOutSrt = relink(r.output_srt, OUTPUTS_DIR);
    if (
      fixedTitle !== r.title ||
      fixedSrc !== r.source_video_name ||
      fixedBgm !== r.bgm_name ||
      fixedSrcPath !== r.source_video_path ||
      fixedBgmPath !== r.bgm_path ||
      fixedVoiceWav !== r.master_voice_wav ||
      fixedVoiceMp3 !== r.master_voice_mp3 ||
      fixedOutMp4 !== r.output_mp4 ||
      fixedOutSrt !== r.output_srt
    ) {
      fixStmt.run(
        fixedTitle,
        fixedSrc,
        fixedBgm,
        fixedSrcPath,
        fixedBgmPath,
        fixedVoiceWav,
        fixedVoiceMp3,
        fixedOutMp4,
        fixedOutSrt,
        r.id
      );
    }
  }
}

seedDefaults();

export function maskApiKey(key) {
  if (!key || key.length < 10) return '****';
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}

export function getApiKeys({ includeRaw = false } = {}) {
  const keys = getSetting('api_keys', []);
  if (includeRaw) return keys;
  return keys.map((k) => ({
    id: k.id,
    label: k.label,
    maskedKey: maskApiKey(k.key),
    enabled: k.enabled !== false,
    source: k.source || 'ui',
    addedAt: k.addedAt
  }));
}

export function appendRouterLog({ taskType, keyLabel, modelId, status, httpStatus = 0, latencyMs = 0, message = '' }) {
  db.prepare(`
    INSERT INTO router_logs (timestamp, task_type, key_label, model_id, status, http_status, latency_ms, message)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(nowIso(), taskType, keyLabel, modelId, status, httpStatus, latencyMs, String(message).slice(0, 500));

  // Keep only recent 250 logs
  db.prepare(`
    DELETE FROM router_logs
    WHERE id NOT IN (SELECT id FROM router_logs ORDER BY id DESC LIMIT 250)
  `).run();
}

export function getRouterLogs(limit = 60) {
  return db.prepare('SELECT * FROM router_logs ORDER BY id DESC LIMIT ?').all(limit);
}

export function getDictionaryEntries({ onlyEnabled = false } = {}) {
  if (onlyEnabled) {
    return db.prepare('SELECT * FROM dictionary_entries WHERE enabled = 1 ORDER BY id ASC').all();
  }
  return db.prepare('SELECT * FROM dictionary_entries ORDER BY id ASC').all();
}
