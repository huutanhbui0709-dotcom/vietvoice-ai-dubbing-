/**
 * Client-side per-segment live audio scheduler & exact timeline schedule mirror.
 *
 * Replaces server-baked master-voice.mp3 during interactive Timeline Preview ("sync" mode)
 * so dragging, resizing, or editing any segment reflects in playback with 0ms latency
 * (no server FFmpeg wait, no MP3 re-download, no stale audio at old timestamps).
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * Exact mirror of server computeTimelineSchedule() in server/services/videoStudioService.js.
 * Gives 0ms optimistic effectiveStartSec / effectiveEndSec / appliedExtraSpeed / fitStatus on drag.
 */
export function computeTimelineScheduleClient(segments = [], config = {}, videoDurationSec = 0) {
  const fitMode = config?.fitMode || 'fit_slot';
  const maxAutoSpeed = clamp(Number(config?.maxAutoSpeed || 1.45), 1.05, 2.2);
  const scheduled = [];
  let cursorEndSec = 0;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const nextSeg = segments[i + 1] || null;
    const startSec = Math.max(0, Number(seg.startSec || 0));
    const endSec = Math.max(startSec + 0.3, Number(seg.endSec || startSec + 3));
    const slotDur = Math.max(0.3, endSec - startSec);
    const rawDur = Number(seg.rawDurationSec || 0);

    if (!rawDur || !seg.hasAudio) {
      scheduled.push({
        ...seg,
        index: i + 1,
        slotDurationSec: Number(slotDur.toFixed(2)),
        appliedExtraSpeed: 1.0,
        fittedDurationSec: 0,
        effectiveStartSec: Number(startSec.toFixed(3)),
        effectiveEndSec: Number(endSec.toFixed(3)),
        fitStatus: 'pending'
      });
      continue;
    }

    let effectiveStart = startSec;
    let appliedExtraSpeed = 1.0;

    if (fitMode === 'natural_push') {
      effectiveStart = Math.max(startSec, cursorEndSec);
      appliedExtraSpeed = 1.0;
    } else {
      effectiveStart = Math.max(startSec, cursorEndSec);
      const nextBoundary = nextSeg
        ? Math.max(effectiveStart + 0.3, Number(nextSeg.startSec) - 0.05)
        : videoDurationSec > effectiveStart
          ? videoDurationSec
          : effectiveStart + Math.max(slotDur, rawDur);

      const targetWindow =
        fitMode === 'avoid_overlap'
          ? nextBoundary - effectiveStart
          : Math.min(slotDur, nextBoundary - effectiveStart);

      const safeWindow = Math.max(0.35, targetWindow);
      if (rawDur > safeWindow + 0.04) {
        appliedExtraSpeed = clamp(Number((rawDur / safeWindow).toFixed(3)), 1.0, maxAutoSpeed);
      }
    }

    const fittedDur = Number((rawDur / appliedExtraSpeed).toFixed(3));
    const effectiveEnd = Number((effectiveStart + fittedDur).toFixed(3));
    cursorEndSec = effectiveEnd + 0.03;

    let fitStatus = 'ok';
    const hardLimit = nextSeg
      ? Number(nextSeg.startSec) + 0.05
      : Math.max(endSec + 1.0, videoDurationSec || Infinity);
    if (effectiveEnd > hardLimit || (fitMode === 'fit_slot' && fittedDur > slotDur + 0.25)) {
      fitStatus = 'overflow';
    } else if (appliedExtraSpeed > 1.03) {
      fitStatus = 'sped_up';
    }

    scheduled.push({
      ...seg,
      index: i + 1,
      slotDurationSec: Number(slotDur.toFixed(2)),
      appliedExtraSpeed: Number(appliedExtraSpeed.toFixed(2)),
      fittedDurationSec: fittedDur,
      effectiveStartSec: Number(effectiveStart.toFixed(3)),
      effectiveEndSec: effectiveEnd,
      fitStatus
    });
  }

  return scheduled;
}

export function buildSegmentAudioKey(projectId, seg) {
  if (!projectId || !seg?.id) return '';
  const tag =
    seg.audioKey ||
    `${seg.modelId || 'v'}_${Number(seg.rawDurationSec || 0).toFixed(2)}_${(seg.spokenText || '').length}`;
  return `${projectId}:${seg.id}:${tag}`;
}

const POOL_SIZE = 3;
const MAX_CONCURRENT_FETCH = 2;

export function createSegmentAudioEngine({ buildUrl, getLiveState }) {
  let currentProjectId = '';
  const blobUrls = new Map(); // cacheKey -> objectURL
  const inFlight = new Map(); // cacheKey -> Promise<string | null>
  const fetchQueue = [];
  let activeFetches = 0;
  let fetchGeneration = 0;

  const pool = Array.from({ length: POOL_SIZE }, () => {
    const el = new Audio();
    el.preload = 'auto';
    el.preservesPitch = true;
    const slot = {
      el,
      active: false,
      segId: null,
      cacheKey: '',
      needsInitialSeek: false,
      lastUsed: 0
    };
    el.addEventListener('loadedmetadata', () => {
      if (!slot.active) return;
      const live = getLiveState?.();
      if (!live || !live.isPlaying) {
        el.pause();
        return;
      }
      const seg = (live.segments || []).find((s) => s.id === slot.segId);
      if (!seg || !seg.hasAudio) {
        el.pause();
        slot.active = false;
        slot.segId = null;
        return;
      }
      const extraSpeed = clamp(Number(seg.appliedExtraSpeed || 1), 0.5, 2.5);
      const rate = clamp(extraSpeed * Number(live.previewSpeed || 1), 0.25, 4.0);
      const targetOffset = Math.max(0, (live.playheadSec - Number(seg.effectiveStartSec || 0)) * extraSpeed);
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : Number(seg.rawDurationSec || 0);
      if (dur > 0 && targetOffset >= dur - 0.025) {
        el.pause();
        return;
      }
      el.volume = clamp(Number(live.volume ?? 1), 0, 1);
      el.preservesPitch = true;
      el.playbackRate = rate;
      try {
        el.currentTime = dur > 0 ? Math.min(targetOffset, Math.max(0, dur - 0.02)) : targetOffset;
      } catch {}
      slot.needsInitialSeek = false;
      el.play().catch(() => {});
    });
    return slot;
  });

  function pauseAll() {
    for (const slot of pool) {
      slot.active = false;
      slot.segId = null;
      slot.needsInitialSeek = false;
      if (!slot.el.paused) {
        slot.el.pause();
      }
    }
  }

  function clearProjectCache(nextProjectId = '') {
    pauseAll();
    fetchGeneration++;
    fetchQueue.length = 0;
    inFlight.clear();
    for (const slot of pool) {
      slot.cacheKey = '';
      slot.el.removeAttribute('src');
      slot.el.load();
    }
    for (const url of blobUrls.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }
    blobUrls.clear();
    currentProjectId = nextProjectId;
  }

  function pumpQueue() {
    while (activeFetches < MAX_CONCURRENT_FETCH && fetchQueue.length > 0) {
      const task = fetchQueue.shift();
      if (!task || task.gen !== fetchGeneration || blobUrls.has(task.cacheKey)) continue;
      activeFetches++;
      fetch(task.url, { cache: 'force-cache' })
        .then((res) => (res.ok ? res.blob() : null))
        .then((blob) => {
          if (!blob || task.gen !== fetchGeneration) {
            task.resolve(null);
            return;
          }
          const objUrl = URL.createObjectURL(blob);
          blobUrls.set(task.cacheKey, objUrl);
          task.resolve(objUrl);
          // Re-sync immediately if playhead is currently waiting on this segment
          const live = getLiveState?.();
          if (live && live.isPlaying) {
            sync(live);
          }
        })
        .catch(() => {
          task.resolve(null);
        })
        .finally(() => {
          inFlight.delete(task.cacheKey);
          activeFetches--;
          pumpQueue();
        });
    }
  }

  function ensureLoaded(projectId, seg, { highPriority = false } = {}) {
    if (!projectId || !seg?.id || !seg.hasAudio) return null;
    const cacheKey = buildSegmentAudioKey(projectId, seg);
    if (blobUrls.has(cacheKey)) return blobUrls.get(cacheKey);
    if (inFlight.has(cacheKey)) return null;

    const url = buildUrl(projectId, seg);
    const gen = fetchGeneration;
    let resolveFn;
    const promise = new Promise((resolve) => {
      resolveFn = resolve;
    });
    inFlight.set(cacheKey, promise);
    const task = { cacheKey, url, gen, resolve: resolveFn };
    if (highPriority) {
      fetchQueue.unshift(task);
    } else {
      fetchQueue.push(task);
    }
    pumpQueue();
    return null;
  }

  function prefetchAround(projectId, segments, playheadSec) {
    if (!projectId || !Array.isArray(segments) || segments.length === 0) return;
    if (projectId !== currentProjectId) {
      clearProjectCache(projectId);
    }
    const voiced = segments.filter((s) => s && s.hasAudio);
    if (voiced.length === 0) return;

    // Pick segments covering playhead plus the next 2 upcoming segments
    const targets = [];
    for (const seg of voiced) {
      const sStart = Number(seg.effectiveStartSec ?? seg.startSec ?? 0);
      const sEnd = Number(seg.effectiveEndSec ?? seg.endSec ?? sStart);
      if (playheadSec >= sStart - 0.5 && playheadSec <= sEnd + 0.5) {
        targets.push({ seg, high: true });
      } else if (sStart > playheadSec && targets.length < 3) {
        targets.push({ seg, high: false });
      }
      if (targets.length >= 3) break;
    }
    if (targets.length === 0 && voiced[0]) {
      targets.push({ seg: voiced[0], high: false });
    }
    for (const t of targets) {
      ensureLoaded(projectId, t.seg, { highPriority: t.high });
    }
  }

  function pickSlotFor(segId, cacheKey) {
    // 1. Already bound to this exact segment & audio version
    const exact = pool.find((s) => s.active && s.segId === segId && s.cacheKey === cacheKey);
    if (exact) return exact;
    // 2. Inactive slot that already has this exact blob loaded (<1ms instant resume)
    const warm = pool.find((s) => !s.active && s.cacheKey === cacheKey);
    if (warm) return warm;
    // 3. Least-recently-used inactive slot
    const inactive = pool.filter((s) => !s.active).sort((a, b) => a.lastUsed - b.lastUsed);
    if (inactive.length > 0) return inactive[0];
    // 4. Fallback: steal oldest slot
    return [...pool].sort((a, b) => a.lastUsed - b.lastUsed)[0];
  }

  function sync({ projectId, playheadSec, isPlaying, segments, volume = 1, previewSpeed = 1 }) {
    if (!projectId) {
      pauseAll();
      return;
    }
    if (projectId !== currentProjectId) {
      clearProjectCache(projectId);
    }

    const segs = Array.isArray(segments) ? segments : [];
    prefetchAround(projectId, segs, playheadSec);

    if (!isPlaying) {
      pauseAll();
      return;
    }

    const desired = [];
    for (const seg of segs) {
      if (!seg || !seg.hasAudio) continue;
      const sStart = Number(seg.effectiveStartSec ?? seg.startSec ?? 0);
      const sEnd = Number(seg.effectiveEndSec ?? seg.endSec ?? sStart);
      if (sEnd <= sStart + 0.02) continue;
      if (playheadSec >= sStart - 0.015 && playheadSec < sEnd - 0.02) {
        desired.push({
          seg,
          cacheKey: buildSegmentAudioKey(projectId, seg)
        });
        if (desired.length >= POOL_SIZE) break;
      }
    }

    const desiredById = new Map(desired.map((d) => [d.seg.id, d.cacheKey]));

    // Step A: Immediately stop any slot whose segment is no longer active at playheadSec
    // (0ms cutoff when user drags a segment away or scrubs past it)
    for (const slot of pool) {
      if (!slot.active) continue;
      const expectedKey = desiredById.get(slot.segId);
      if (!expectedKey || expectedKey !== slot.cacheKey) {
        slot.active = false;
        slot.segId = null;
        slot.needsInitialSeek = false;
        if (!slot.el.paused) {
          slot.el.pause();
        }
      }
    }

    // Step B: Start or drift-correct every segment currently under playheadSec
    const clampedVol = clamp(Number(volume ?? 1), 0, 1);
    const now = performance.now();

    for (const { seg, cacheKey } of desired) {
      const extraSpeed = clamp(Number(seg.appliedExtraSpeed || 1), 0.5, 2.5);
      const rate = clamp(extraSpeed * Number(previewSpeed || 1), 0.25, 4.0);
      const targetOffset = Math.max(0, (playheadSec - Number(seg.effectiveStartSec ?? seg.startSec ?? 0)) * extraSpeed);
      const rawDur = Number(seg.rawDurationSec || 0);
      if (rawDur > 0 && targetOffset >= rawDur - 0.025) {
        continue;
      }

      const blobUrl = blobUrls.get(cacheKey);
      if (!blobUrl) {
        ensureLoaded(projectId, seg, { highPriority: true });
        continue;
      }

      const slot = pickSlotFor(seg.id, cacheKey);
      const el = slot.el;
      slot.active = true;
      slot.segId = seg.id;
      slot.lastUsed = now;

      if (Math.abs(el.volume - clampedVol) > 0.01) {
        el.volume = clampedVol;
      }
      el.preservesPitch = true;
      if (Math.abs(el.playbackRate - rate) > 0.01) {
        el.playbackRate = rate;
      }

      if (slot.cacheKey !== cacheKey) {
        slot.cacheKey = cacheKey;
        slot.needsInitialSeek = true;
        el.src = blobUrl;
        el.load();
        continue; // loadedmetadata handler will seek accurately and play
      }

      if (el.readyState >= 1) {
        const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : rawDur;
        const clampedTarget = dur > 0 ? Math.min(targetOffset, Math.max(0, dur - 0.02)) : targetOffset;
        const drift = Math.abs(el.currentTime - clampedTarget);
        if (slot.needsInitialSeek || el.ended || drift > 0.16) {
          try {
            el.currentTime = clampedTarget;
          } catch {}
          slot.needsInitialSeek = false;
        }
        if (el.paused && !el.ended) {
          el.play().catch(() => {});
        }
      }
    }
  }

  function updateVolumeAndSpeed({ volume, previewSpeed, segments }) {
    const clampedVol = clamp(Number(volume ?? 1), 0, 1);
    for (const slot of pool) {
      slot.el.volume = clampedVol;
      if (slot.active && slot.segId) {
        const seg = (segments || []).find((s) => s.id === slot.segId);
        const extraSpeed = clamp(Number(seg?.appliedExtraSpeed || 1), 0.5, 2.5);
        slot.el.preservesPitch = true;
        slot.el.playbackRate = clamp(extraSpeed * Number(previewSpeed || 1), 0.25, 4.0);
      }
    }
  }

  function dispose() {
    clearProjectCache('');
  }

  return {
    sync,
    pauseAll,
    prefetchAround,
    updateVolumeAndSpeed,
    clearProjectCache,
    dispose
  };
}
