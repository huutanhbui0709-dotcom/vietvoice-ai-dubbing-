import json
import os
import shutil
import sys
import time
import uuid
import pycapcut as cc
from pycapcut import assets
import sticker_renderer


def sec_to_us(sec: float) -> int:
    return max(0, int(round(float(sec) * 1_000_000)))


def hex_to_rgb01(hex_str: str, fallback=(1.0, 1.0, 1.0)) -> tuple[float, float, float]:
    s = str(hex_str or "").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return fallback
    try:
        return (
            round(int(s[0:2], 16) / 255.0, 4),
            round(int(s[2:4], 16) / 255.0, 4),
            round(int(s[4:6], 16) / 255.0, 4),
        )
    except ValueError:
        return fallback


def normalize_hex6(hex_str: str, fallback: str = "#000000") -> str:
    s = str(hex_str or "").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return fallback
    try:
        int(s, 16)
        return f"#{s.lower()}"
    except ValueError:
        return fallback


def main() -> int:
    raw = sys.stdin.buffer.read().decode("utf-8-sig")
    cfg = json.loads(raw)

    out_dir = cfg["outputDir"]
    draft_name = cfg["draftName"]
    draft_uuid = cfg.get("draftUuid") or str(uuid.uuid4()).upper()
    placeholder = f"##_draftpath_placeholder_{draft_uuid}_##"

    materials_dir = os.path.join(out_dir, "materials")
    video_dir = os.path.join(materials_dir, "video")
    voice_dir = os.path.join(materials_dir, "voice")
    bgm_dir = os.path.join(materials_dir, "bgm")
    for d in (video_dir, voice_dir, bgm_dir):
        os.makedirs(d, exist_ok=True)

    # 1. Copy source video into portable draft materials folder
    src_video_orig = cfg["videoPath"]
    video_ext = os.path.splitext(src_video_orig)[1] or ".mp4"
    video_filename = f"video_goc{video_ext}"
    portable_video_abs = os.path.join(video_dir, video_filename)
    shutil.copy2(src_video_orig, portable_video_abs)

    width = int(cfg.get("videoWidth") or 1920)
    height = int(cfg.get("videoHeight") or 1080)
    fps = max(1, int(round(float(cfg.get("videoFps") or 30))))

    script = cc.ScriptFile(width, height, fps, maintrack_adsorb=False)

    # 2. Main Video Track
    video_mat = cc.VideoMaterial(portable_video_abs)
    trim_start = max(0.0, float(cfg.get("trimStartSec") or 0.0))
    raw_video_dur_sec = video_mat.duration / 1_000_000.0
    trim_end = float(cfg.get("trimEndSec") or 0.0)
    if trim_end <= trim_start + 0.1 or trim_end > raw_video_dur_sec:
        trim_end = raw_video_dur_sec

    video_speed = max(0.5, min(2.0, float(cfg.get("videoSpeed") or 1.0)))
    orig_vol = max(0.0, min(2.0, float(cfg.get("originalVolume") or 0.0)))

    src_dur_us = max(100_000, sec_to_us(trim_end - trim_start))
    target_dur_us = max(100_000, int(round(src_dur_us / video_speed)))

    script.add_track(cc.TrackType.video, "MainVideo")
    video_seg = cc.VideoSegment(
        video_mat,
        cc.Timerange(0, target_dur_us),
        source_timerange=cc.Timerange(sec_to_us(trim_start), src_dur_us),
        speed=video_speed if abs(video_speed - 1.0) > 0.01 else None,
        volume=orig_vol,
    )
    script.add_segment(video_seg, "MainVideo")

    # 3. Voiceover Audio Track (each segment placed individually for full CapCut editing!)
    segments = cfg.get("segments") or []
    voice_vol = max(0.0, min(2.5, float(cfg.get("voiceVolume") or 1.0)))
    has_voice_track = any(s.get("audioPath") and os.path.exists(s["audioPath"]) for s in segments)

    path_rewrites = {
        os.path.abspath(portable_video_abs): f"{placeholder}/materials/video/{video_filename}"
    }

    if has_voice_track:
        script.add_track(cc.TrackType.audio, "Voiceover")

    last_voice_end_us = 0
    for seg in segments:
        audio_src = seg.get("audioPath")
        if not audio_src or not os.path.exists(audio_src):
            continue

        seg_idx = int(seg.get("index") or 1)
        a_ext = os.path.splitext(audio_src)[1] or ".mp3"
        voice_filename = f"doan_{seg_idx:03d}{a_ext}"
        portable_voice_abs = os.path.join(voice_dir, voice_filename)
        shutil.copy2(audio_src, portable_voice_abs)
        path_rewrites[os.path.abspath(portable_voice_abs)] = (
            f"{placeholder}/materials/voice/{voice_filename}"
        )

        audio_mat = cc.AudioMaterial(portable_voice_abs)
        eff_start = float(seg.get("effectiveStartSec") or seg.get("startSec") or 0.0)
        eff_end = float(seg.get("effectiveEndSec") or seg.get("endSec") or (eff_start + 2.0))
        if eff_end <= trim_start or eff_start >= trim_end:
            continue

        adj_start_sec = max(0.0, (eff_start - trim_start) / video_speed)
        start_us = max(last_voice_end_us, sec_to_us(adj_start_sec))
        extra_speed = max(0.5, min(2.5, float(seg.get("appliedExtraSpeed") or 1.0))) * video_speed
        mat_dur_us = audio_mat.duration
        seg_target_dur_us = max(100_000, int(round(mat_dur_us / extra_speed)))

        remaining_us = target_dur_us - start_us
        if remaining_us < 100_000:
            continue

        audio_seg = cc.AudioSegment(
            audio_mat,
            cc.Timerange(start_us, seg_target_dur_us),
            source_timerange=cc.Timerange(0, mat_dur_us),
            speed=extra_speed if abs(extra_speed - 1.0) > 0.01 else None,
            volume=voice_vol,
        )
        script.add_segment(audio_seg, "Voiceover")
        last_voice_end_us = start_us + seg_target_dur_us + 10_000

    # 4. Optional Background Music Track (looped across total video duration)
    bgm_src = cfg.get("bgmPath")
    bgm_vol = float(cfg.get("bgmVolume") or 0.15)
    if bgm_src and os.path.exists(bgm_src) and bgm_vol > 0.005:
        bgm_ext = os.path.splitext(bgm_src)[1] or ".mp3"
        bgm_filename = f"nhac_nen{bgm_ext}"
        portable_bgm_abs = os.path.join(bgm_dir, bgm_filename)
        shutil.copy2(bgm_src, portable_bgm_abs)
        path_rewrites[os.path.abspath(portable_bgm_abs)] = (
            f"{placeholder}/materials/bgm/{bgm_filename}"
        )

        bgm_mat = cc.AudioMaterial(portable_bgm_abs)
        script.add_track(cc.TrackType.audio, "BGM")
        cursor_us = 0
        while cursor_us < target_dur_us and bgm_mat.duration > 100_000:
            chunk_us = min(bgm_mat.duration, target_dur_us - cursor_us)
            if chunk_us < 100_000:
                break
            bgm_seg = cc.AudioSegment(
                bgm_mat,
                cc.Timerange(cursor_us, chunk_us),
                source_timerange=cc.Timerange(0, chunk_us),
                volume=max(0.0, min(1.5, bgm_vol)),
            )
            script.add_segment(bgm_seg, "BGM")
            cursor_us += chunk_us

    # 5. Vietnamese Subtitle / Text Track (fully editable inside CapCut!)
    sub_segs = [s for s in segments if (s.get("subtitleText") or "").strip()]
    if sub_segs:
        script.add_track(cc.TrackType.text, "Subtitles")
        sub_pos = cfg.get("subtitlePosition") or "bottom"
        sub_size_key = cfg.get("subtitleSize") or "medium"
        raw_font_px = float(cfg.get("subtitleFontSize") or 0)
        if raw_font_px >= 18:
            font_size = round(max(4.5, min(15.0, raw_font_px * (8.0 / 42.0))), 2)
        else:
            font_size = 9.5 if sub_size_key == "large" else 6.5 if sub_size_key == "small" else 8.0

        margin_v = max(12.0, min(240.0, float(cfg.get("subtitleMarginV", 52))))
        edge_y = max(0.05, min(0.92, 1.0 - (margin_v / 540.0) - 0.12))
        transform_y = edge_y if sub_pos == "top" else (0.0 if sub_pos == "middle" else -edge_y)

        txt_rgb = hex_to_rgb01(cfg.get("subtitleTextColor") or "#ffffff", (1.0, 1.0, 1.0))
        outline_rgb = hex_to_rgb01(cfg.get("subtitleOutlineColor") or "#000000", (0.0, 0.0, 0.0))
        outline_w = max(0.0, min(6.0, float(cfg.get("subtitleOutlineWidth", 2))))
        bg_hex = normalize_hex6(cfg.get("subtitleBgColor") or "#000000", "#000000")
        bg_opacity = max(0.0, min(1.0, float(cfg.get("subtitleBgOpacity", 0.75))))
        is_bold = bool(cfg.get("subtitleBold", True))

        cc_border = (
            cc.TextBorder(alpha=1.0, color=outline_rgb, width=round(outline_w * 16.0, 1))
            if outline_w > 0.05
            else None
        )
        cc_bg = (
            cc.TextBackground(color=bg_hex, alpha=round(bg_opacity, 3), round_radius=0.25)
            if bg_opacity > 0.01
            else None
        )

        last_text_end_us = 0
        for seg in sub_segs:
            raw_start = float(seg.get("effectiveStartSec") or seg.get("startSec") or 0.0)
            raw_end = float(seg.get("effectiveEndSec") or seg.get("endSec") or (raw_start + 2.0))
            if raw_end <= trim_start or raw_start >= trim_end:
                continue

            adj_start = max(0.0, (raw_start - trim_start) / video_speed)
            start_us = max(last_text_end_us, sec_to_us(adj_start))
            adj_end = max(adj_start + 0.25, (min(raw_end, trim_end) - trim_start) / video_speed)
            end_us = max(start_us + 250_000, sec_to_us(adj_end))
            dur_us = end_us - start_us
            if dur_us < 100_000:
                continue

            txt_seg = cc.TextSegment(
                str(seg["subtitleText"]).strip(),
                cc.Timerange(start_us, dur_us),
                style=cc.TextStyle(
                    size=font_size,
                    bold=is_bold,
                    color=txt_rgb,
                    align=1,
                    auto_wrapping=True,
                    max_line_width=0.84,
                ),
                border=cc_border,
                background=cc_bg,
                clip_settings=cc.ClipSettings(transform_y=transform_y),
            )
            script.add_segment(txt_seg, "Subtitles")
            last_text_end_us = start_us + dur_us + 10_000

    # 5b. Overlay Sticker / Callout Tracks (shapes, arrows, badges rendered to crisp RGBA PNGs)
    raw_stickers = cfg.get("stickers") or []
    sticker_dir = os.path.join(materials_dir, "stickers")
    os.makedirs(sticker_dir, exist_ok=True)

    packed_tracks: list[tuple[int, list[tuple[dict, int, int]]]] = []
    for s_idx, stk in enumerate(raw_stickers):
        raw_start = float(stk.get("startSec") or 0.0)
        raw_end = float(stk.get("endSec") or (raw_start + 3.0))
        if raw_end <= trim_start or raw_start >= trim_end:
            continue

        adj_start = max(0.0, (raw_start - trim_start) / video_speed)
        adj_end = max(adj_start + 0.15, (min(raw_end, trim_end) - trim_start) / video_speed)
        start_us = sec_to_us(adj_start)
        dur_us = min(target_dur_us - start_us, sec_to_us(adj_end - adj_start))
        if dur_us < 100_000:
            continue

        placed = False
        for t_idx, (last_end_us, items) in enumerate(packed_tracks):
            if start_us >= last_end_us:
                items.append((stk, start_us, dur_us))
                packed_tracks[t_idx] = (start_us + dur_us + 10_000, items)
                placed = True
                break
        if not placed:
            packed_tracks.append((start_us + dur_us + 10_000, [(stk, start_us, dur_us)]))

    stk_counter = 0
    for t_idx, (_, track_items) in enumerate(packed_tracks):
        track_name = f"Stickers_{t_idx + 1}"
        script.add_track(cc.TrackType.video, track_name, relative_index=10 + t_idx)
        for stk, start_us, dur_us in track_items:
            stk_counter += 1
            stk_unrotated = dict(stk)
            stk_unrotated["rotation"] = 0
            stk_filename = f"sticker_{stk_counter:03d}.png"
            portable_stk_abs = os.path.join(sticker_dir, stk_filename)
            _, _, img_w, img_h = sticker_renderer.render_sticker_png(
                stk_unrotated, width, height, portable_stk_abs
            )
            path_rewrites[os.path.abspath(portable_stk_abs)] = (
                f"{placeholder}/materials/stickers/{stk_filename}"
            )

            stk_mat = cc.VideoMaterial(portable_stk_abs)
            x_pct = float(stk.get("xPct") or 30.0)
            y_pct = float(stk.get("yPct") or 30.0)
            w_pct = max(2.0, float(stk.get("wPct") or 20.0))
            h_pct = max(2.0, float(stk.get("hPct") or 12.0))
            cx_pct = x_pct + w_pct / 2.0
            cy_pct = y_pct + h_pct / 2.0

            transform_x = (cx_pct - 50.0) / 50.0
            transform_y = (50.0 - cy_pct) / 50.0
            fit_scale = min(width / max(1, img_w), height / max(1, img_h))
            scale_val = 1.0 / max(0.01, fit_scale)
            rot = float(stk.get("rotation") or 0.0)

            stk_seg = cc.VideoSegment(
                stk_mat,
                cc.Timerange(start_us, dur_us),
                clip_settings=cc.ClipSettings(
                    scale_x=scale_val,
                    scale_y=scale_val,
                    transform_x=transform_x,
                    transform_y=transform_y,
                    rotation=rot,
                ),
            )
            script.add_segment(stk_seg, track_name)

    # 6. Serialize draft_content.json and rewrite local server paths to portable placeholder paths
    content_json_str = script.dumps()
    for abs_path, portable_ref in path_rewrites.items():
        escaped_abs = json.dumps(abs_path)[1:-1]
        escaped_portable = json.dumps(portable_ref)[1:-1]
        content_json_str = content_json_str.replace(escaped_abs, escaped_portable)
        # Also replace forward-slash variant just in case
        fwd_abs = abs_path.replace("\\", "/")
        content_json_str = content_json_str.replace(fwd_abs, portable_ref)

    with open(os.path.join(out_dir, "draft_content.json"), "w", encoding="utf-8") as f:
        f.write(content_json_str)

    # 7. Create draft_meta_info.json
    with open(assets.get_asset_path("DRAFT_META_TEMPLATE"), "r", encoding="utf-8") as f:
        meta = json.load(f)

    now_us = int(time.time() * 1_000_000)
    meta["draft_id"] = draft_uuid
    meta["draft_name"] = draft_name
    meta["draft_fold_path"] = placeholder
    meta["draft_root_path"] = f"{placeholder}/.."
    meta["tm_draft_create"] = now_us
    meta["tm_draft_modified"] = now_us
    meta["tm_duration"] = script.duration

    with open(os.path.join(out_dir, "draft_meta_info.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=4)

    # 8. Write SRT file alongside draft
    if cfg.get("srtContent"):
        with open(os.path.join(out_dir, "subtitles.srt"), "w", encoding="utf-8") as f:
            f.write(cfg["srtContent"])

    # 9. Write 1-click Windows CapCut Installer (.bat) & clear guide (.txt)
    bat_template = r"""@echo off
chcp 65001 >nul
setlocal
set "SRC=%~dp0"
if "%SRC:~-1%"=="\" set "SRC=%SRC:~0,-1%"
set "DRAFT_NAME=__DRAFT_NAME__"
set "PLACEHOLDER=__PLACEHOLDER__"
set "CAPCUT_ROOT=%LOCALAPPDATA%\CapCut\User Data\Projects\com.lveditor.draft"

if not exist "%CAPCUT_ROOT%" (
  echo Khong tim thay thu muc mac dinh: "%CAPCUT_ROOT%"
  set /p "CAPCUT_ROOT=Dan duong dan thu muc CapCut Drafts cua ban (hoac Enter de tao moi mac dinh): "
)
if "%CAPCUT_ROOT%"=="" set "CAPCUT_ROOT=%LOCALAPPDATA%\CapCut\User Data\Projects\com.lveditor.draft"

set "DEST=%CAPCUT_ROOT%\%DRAFT_NAME%"
echo Dang cai dat du an vao: "%DEST%"
if not exist "%CAPCUT_ROOT%" mkdir "%CAPCUT_ROOT%"
xcopy "%SRC%" "%DEST%" /E /I /Y >nul

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$dest = '%DEST%'; $root = '%CAPCUT_ROOT%'; $ph = '%PLACEHOLDER%';" ^
  "$destFwd = $dest.Replace('\', '/'); $rootFwd = $root.Replace('\', '/');" ^
  "$enc = New-Object System.Text.UTF8Encoding($false);" ^
  "foreach ($f in @('draft_content.json','draft_meta_info.json')) {" ^
  "  $p = Join-Path $dest $f;" ^
  "  if (Test-Path $p) {" ^
  "    $c = [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8);" ^
  "    $c = $c.Replace($ph + '/..', $rootFwd).Replace($ph, $destFwd);" ^
  "    [System.IO.File]::WriteAllText($p, $c, $enc);" ^
  "  }" ^
  "}"

echo.
echo Hoan tat! Hay mo CapCut Desktop (hoac tat mo lai) de thay du an "%DRAFT_NAME%".
pause
"""
    bat_script = bat_template.replace("__DRAFT_NAME__", draft_name).replace(
        "__PLACEHOLDER__", placeholder
    )
    with open(os.path.join(out_dir, "MO_TRONG_CAPCUT.bat"), "w", encoding="utf-8") as f:
        f.write(bat_script.replace("\n", "\r\n"))

    guide = f"""HUONG DAN MO DU AN TRONG CAPCUT DESKTOP
======================================
1. Giai nen thu muc nay ra may tinh co cai CapCut Desktop.
2. Cach nhanh nhat (Windows):
   - Bam dup vao file "MO_TRONG_CAPCUT.bat" ben trong thu muc nay.
   - Script se tu copy du an vao thu muc CapCut Drafts va gan dung duong dan video/am thanh.
   - Mo CapCut Desktop, du an "{draft_name}" se hien ngay o man hinh chinh voi du:
     + Track Video goc (da cat Trim theo cau hinh)
     + Track Audio Voiceover (tach rieng tung doan dung moc thoi gian de ban keo/chinh tuy y)
     + Track Nhac nen (neu co)
     + Track Phu de Text tieng Viet (chinh duoc font, mau, hieu ung trong CapCut)
3. Neu dung CapCut Web hoac macOS:
   - Thu muc "materials/" da gom san video, tung file giong doc .mp3 va file "subtitles.srt" de keo tha truc tiep.
"""
    with open(os.path.join(out_dir, "HUONG_DAN_CAPCUT.txt"), "w", encoding="utf-8") as f:
        f.write(guide)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
