const STORAGE_CODE_KEY = 'vietvoice_team_code';
const STORAGE_NAME_KEY = 'vietvoice_member_name';
const STORAGE_WORKSPACE_KEY = 'vietvoice_workspace_id_v1';
const STORAGE_MEMBER_TOKEN_KEY = 'vietvoice_member_token_v1';
const STORAGE_MEMBER_ID_KEY = 'vietvoice_member_id_v1';

export const CLIENT_TAB_ID =
  typeof globalThis.crypto?.randomUUID === 'function'
    ? `tab_${globalThis.crypto.randomUUID()}`
    : `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

function createClientWorkspaceId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `ws_${globalThis.crypto.randomUUID()}`;
  }
  return `ws_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getLegacyWorkspaceId() {
  return localStorage.getItem(STORAGE_WORKSPACE_KEY) || '';
}

export function getMemberToken() {
  return localStorage.getItem(STORAGE_MEMBER_TOKEN_KEY) || '';
}

export function setStoredMember(member, token) {
  if (token) localStorage.setItem(STORAGE_MEMBER_TOKEN_KEY, token);
  if (member?.id) localStorage.setItem(STORAGE_MEMBER_ID_KEY, member.id);
  if (member?.displayName) localStorage.setItem(STORAGE_NAME_KEY, member.displayName);
}

export function clearStoredMember() {
  localStorage.removeItem(STORAGE_MEMBER_TOKEN_KEY);
  localStorage.removeItem(STORAGE_MEMBER_ID_KEY);
}

export function getWorkspaceId() {
  const memberId = localStorage.getItem(STORAGE_MEMBER_ID_KEY);
  if (memberId) return memberId;
  let id = localStorage.getItem(STORAGE_WORKSPACE_KEY);
  if (!id) {
    id = createClientWorkspaceId();
    localStorage.setItem(STORAGE_WORKSPACE_KEY, id);
  }
  return id;
}

export function getStoredTeamCode() {
  return localStorage.getItem(STORAGE_CODE_KEY) || '';
}

export function setStoredTeamCode(code) {
  if (code) localStorage.setItem(STORAGE_CODE_KEY, code);
  else localStorage.removeItem(STORAGE_CODE_KEY);
}

export function getStoredMemberName() {
  return localStorage.getItem(STORAGE_NAME_KEY) || 'Thành viên nội bộ';
}

export function setStoredMemberName(name) {
  localStorage.setItem(STORAGE_NAME_KEY, name || 'Thành viên nội bộ');
}

export function withAuthCode(url) {
  const params = [];
  const mt = getMemberToken();
  if (mt) params.push(`mt=${encodeURIComponent(mt)}`);
  const wid = getWorkspaceId();
  if (wid) params.push(`wid=${encodeURIComponent(wid)}`);
  const code = getStoredTeamCode();
  if (code) params.push(`code=${encodeURIComponent(code)}`);
  if (params.length === 0) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}${params.join('&')}`;
}

async function request(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  const mt = getMemberToken();
  if (mt) headers['x-member-token'] = mt;
  headers['x-workspace-id'] = getWorkspaceId();
  headers['x-client-id'] = CLIENT_TAB_ID;
  const code = getStoredTeamCode();
  if (code) headers['x-team-code'] = code;

  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.requireAuth = Boolean(data.requireAuth);
    err.attempts = data.attempts || [];
    throw err;
  }
  return data;
}

export const api = {
  initApp: () => request('/api/init'),
  authStatus: () => request('/api/auth/status'),
  verifyAuth: (code) => request('/api/auth/verify', { method: 'POST', body: JSON.stringify({ code }) }),
  memberMe: () => request('/api/member/me'),
  memberLogin: (payload) =>
    request('/api/member/login', { method: 'POST', body: JSON.stringify(payload) }),
  bootstrap: () => request('/api/bootstrap'),

  uploadTextFile: (file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request('/api/upload-text', { method: 'POST', body: fd });
  },

  normalizeText: (payload) =>
    request('/api/normalize', { method: 'POST', body: JSON.stringify(payload) }),

  previewChunks: (payload) =>
    request('/api/preview-chunks', { method: 'POST', body: JSON.stringify(payload) }),

  previewVoice: (payload) =>
    request('/api/preview-voice', { method: 'POST', body: JSON.stringify(payload) }),

  createJob: (payload) =>
    request('/api/jobs', { method: 'POST', body: JSON.stringify(payload) }),

  listJobs: (q = '') =>
    request(`/api/jobs${q ? `?q=${encodeURIComponent(q)}` : ''}`),

  getJob: (id) => request(`/api/jobs/${id}`),
  shareJob: (id, isShared) =>
    request(`/api/jobs/${id}/share`, {
      method: 'PATCH',
      body: JSON.stringify({ isShared: Boolean(isShared) })
    }),
  deleteJob: (id) => request(`/api/jobs/${id}`, { method: 'DELETE' }),

  listDictionary: () => request('/api/dictionary'),
  addDictionary: (payload) =>
    request('/api/dictionary', { method: 'POST', body: JSON.stringify(payload) }),
  updateDictionary: (id, payload) =>
    request(`/api/dictionary/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteDictionary: (id) => request(`/api/dictionary/${id}`, { method: 'DELETE' }),

  getSettings: () => request('/api/settings'),
  addApiKeys: (payload) =>
    request('/api/settings/keys', { method: 'POST', body: JSON.stringify(payload) }),
  patchApiKey: (id, payload) =>
    request(`/api/settings/keys/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteApiKey: (id) => request(`/api/settings/keys/${id}`, { method: 'DELETE' }),
  probeKeys: () => request('/api/settings/probe', { method: 'POST' }),
  updateModels: (payload) =>
    request('/api/settings/models', { method: 'PUT', body: JSON.stringify(payload) }),
  resetModels: () => request('/api/settings/models/reset', { method: 'POST' }),
  clearCooldowns: () => request('/api/settings/clear-cooldowns', { method: 'POST' }),
  clearCache: () => request('/api/settings/clear-cache', { method: 'POST' }),
  updateAccessCode: (code) =>
    request('/api/settings/access-code', { method: 'PUT', body: JSON.stringify({ code }) }),

  // --- Video Studio ---
  listVideoProjects: () => request('/api/video-projects'),
  getVideoProject: (id) => request(`/api/video-projects/${id}`),
  uploadVideoProject: (file, { title = '', createdBy = '' } = {}) => {
    const fd = new FormData();
    fd.append('video', file);
    if (title) fd.append('title', title);
    if (createdBy) fd.append('createdBy', createdBy);
    return request('/api/video-projects/upload', { method: 'POST', body: fd });
  },
  replaceSourceVideo: (id, file) => {
    const fd = new FormData();
    fd.append('video', file);
    return request(`/api/video-projects/${id}/replace-video`, { method: 'POST', body: fd });
  },
  uploadVideoBgm: (id, file) => {
    const fd = new FormData();
    fd.append('bgm', file);
    return request(`/api/video-projects/${id}/upload-bgm`, { method: 'POST', body: fd });
  },
  removeVideoBgm: (id) =>
    request(`/api/video-projects/${id}/bgm`, { method: 'DELETE' }),
  parseVideoScript: (id, payload) =>
    request(`/api/video-projects/${id}/parse-script`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  updateVideoProject: (id, payload, extraOptions = {}) =>
    request(`/api/video-projects/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
      ...extraOptions
    }),
  synthesizeVideoProject: (id, payload = {}) =>
    request(`/api/video-projects/${id}/synthesize`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  renderVideoProject: (id) =>
    request(`/api/video-projects/${id}/render`, { method: 'POST' }),
  deleteVideoProject: (id) =>
    request(`/api/video-projects/${id}`, { method: 'DELETE' })
};
