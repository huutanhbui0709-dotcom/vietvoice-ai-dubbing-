import json
import math
import os
import sys
from PIL import Image, ImageDraw, ImageFont


def hex_to_rgba(hex_str: str, alpha: float = 1.0) -> tuple[int, int, int, int]:
    s = str(hex_str or "#ef4444").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        s = "ef4444"
    r = int(s[0:2], 16)
    g = int(s[2:4], 16)
    b = int(s[4:6], 16)
    a = max(0, min(255, int(round(alpha * 255))))
    return (r, g, b, a)


def load_vn_font(size_px: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        r"C:\Windows\Fonts\segoeuib.ttf",
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\tahomabd.ttf",
        r"C:\Windows\Fonts\arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, max(10, int(size_px)))
            except Exception:
                continue
    return ImageFont.load_default()


def draw_dashed_line(draw: ImageDraw.ImageDraw, p1, p2, color, width: int, dash_len: int, gap_len: int):
    x1, y1 = p1
    x2, y2 = p2
    dx = x2 - x1
    dy = y2 - y1
    dist = math.hypot(dx, dy)
    if dist < 1:
        return
    ux, uy = dx / dist, dy / dist
    pos = 0.0
    while pos < dist:
        end = min(dist, pos + dash_len)
        draw.line(
            [(x1 + ux * pos, y1 + uy * pos), (x1 + ux * end, y1 + uy * end)],
            fill=color,
            width=width,
        )
        pos += dash_len + gap_len


def draw_dashed_rect(draw: ImageDraw.ImageDraw, box, color, width: int, scale: int):
    x0, y0, x1, y1 = box
    dash = max(8, width * 3)
    gap = max(6, width * 2)
    draw_dashed_line(draw, (x0, y0), (x1, y0), color, width, dash, gap)
    draw_dashed_line(draw, (x1, y0), (x1, y1), color, width, dash, gap)
    draw_dashed_line(draw, (x1, y1), (x0, y1), color, width, dash, gap)
    draw_dashed_line(draw, (x0, y1), (x0, y0), color, width, dash, gap)


def draw_arrow_box(
    draw: ImageDraw.ImageDraw,
    box,
    norm_pts: list[tuple[float, float]],
    fill_rgba,
    outline_rgba,
    stroke_w: int,
):
    x0, y0, x1, y1 = box
    bw = max(8.0, x1 - x0)
    bh = max(8.0, y1 - y0)
    pts = [(x0 + bw * (px / 100.0), y0 + bh * (py / 100.0)) for (px, py) in norm_pts]
    if fill_rgba is not None:
        draw.polygon(pts, fill=fill_rgba)
    if stroke_w > 0 and outline_rgba is not None:
        draw.line(pts + [pts[0]], fill=outline_rgba, width=stroke_w, joint="curve")


def wrap_text_lines(draw: ImageDraw.ImageDraw, text: str, font, max_width: int) -> list[str]:
    lines = []
    for para in text.splitlines():
        words = para.strip().split()
        if not words:
            continue
        cur = words[0]
        for w in words[1:]:
            cand = f"{cur} {w}"
            bbox = draw.textbbox((0, 0), cand, font=font)
            if (bbox[2] - bbox[0]) <= max_width:
                cur = cand
            else:
                lines.append(cur)
                cur = w
        lines.append(cur)
    return lines


def draw_centered_text(
    draw: ImageDraw.ImageDraw,
    box,
    text: str,
    text_rgba,
    font_size: int,
    outline_rgba=(15, 23, 42, 190),
):
    if not text or not text.strip():
        return
    x0, y0, x1, y1 = box
    bw = max(20, x1 - x0)
    bh = max(20, y1 - y0)
    font = load_vn_font(font_size)
    lines = wrap_text_lines(draw, text, font, int(bw * 0.88))
    if not lines:
        return
    stroke = max(1, int(font_size * 0.08)) if outline_rgba else 0
    line_boxes = []
    for ln in lines:
        bb = draw.textbbox((0, 0), ln, font=font, stroke_width=stroke)
        line_boxes.append(bb)
    gap = max(4, int(font_size * 0.22))
    total_h = sum(bb[3] - bb[1] for bb in line_boxes) + gap * (len(lines) - 1)
    y = y0 + (bh - total_h) / 2
    for ln, bb in zip(lines, line_boxes):
        lw = bb[2] - bb[0]
        lh = bb[3] - bb[1]
        x = x0 + (bw - lw) / 2 - bb[0]
        draw.text(
            (x, y - bb[1]),
            ln,
            font=font,
            fill=text_rgba,
            stroke_width=stroke,
            stroke_fill=outline_rgba,
        )
        y += lh + gap


def cubic_bezier(p0, p1, p2, p3, steps=8):
    pts = []
    for i in range(1, steps + 1):
        t = i / steps
        mt = 1.0 - t
        x = (mt**3) * p0[0] + 3 * (mt**2) * t * p1[0] + 3 * mt * (t**2) * p2[0] + (t**3) * p3[0]
        y = (mt**3) * p0[1] + 3 * (mt**2) * t * p1[1] + 3 * mt * (t**2) * p2[1] + (t**3) * p3[1]
        pts.append((x, y))
    return pts


def _cursor_frame_values(progress: float):
    """Compute pointer offset/scale and two ripple ring states for normalized cycle progress [0, 1)."""
    # Pointer press: smooth dip around t=0.24
    if progress < 0.10:
        press = 0.0
    elif progress < 0.24:
        press = (progress - 0.10) / 0.14
    elif progress < 0.40:
        press = 1.0 - (progress - 0.24) / 0.16
    else:
        press = 0.0

    # Ripple 1: active 0.16 -> 0.72
    if 0.16 <= progress <= 0.72:
        u1 = (progress - 0.16) / 0.56
        r1_scale = 0.25 + u1 * 1.05
        r1_alpha = max(0.0, 1.0 - u1) * 0.95
    else:
        r1_scale = 0.0
        r1_alpha = 0.0

    # Ripple 2: active 0.26 -> 0.92
    if 0.26 <= progress <= 0.92:
        u2 = (progress - 0.26) / 0.66
        r2_scale = 0.35 + u2 * 1.40
        r2_alpha = max(0.0, 1.0 - u2) * 0.78
    else:
        r2_scale = 0.0
        r2_alpha = 0.0

    return press, (r1_scale, r1_alpha), (r2_scale, r2_alpha)


def render_sticker_png(
    sticker: dict, canvas_w: int, canvas_h: int, out_path: str, animated: bool = False
) -> tuple[int, int, int, int]:
    """
    Render a single sticker to an anti-aliased RGBA PNG sized cleanly to its bounding box
    (plus rotation padding if rotated). Returns (x_px, y_px, img_w, img_h) on the video canvas.
    """
    x_pct = float(sticker.get("xPct", 30))
    y_pct = float(sticker.get("yPct", 30))
    w_pct = max(2.0, float(sticker.get("wPct", 20)))
    h_pct = max(2.0, float(sticker.get("hPct", 12)))

    x_px = int(round((x_pct / 100.0) * canvas_w))
    y_px = int(round((y_pct / 100.0) * canvas_h))
    w_px = max(16, int(round((w_pct / 100.0) * canvas_w)))
    h_px = max(16, int(round((h_pct / 100.0) * canvas_h)))

    ss = 3  # 3x supersampling for crisp anti-aliased strokes & corners
    W, H = w_px * ss, h_px * ss
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    stype = str(sticker.get("type") or "rect")
    color_hex = str(sticker.get("color") or "#ef4444")
    text_hex = str(sticker.get("textColor") or "#ffffff")
    raw_font_size = sticker.get("fontSize")
    explicit_font_px = (
        max(10 * ss, int(round(max(8.0, min(64.0, float(raw_font_size))) * (canvas_h / 420.0) * ss)))
        if raw_font_size is not None and float(raw_font_size) > 0
        else None
    )
    raw_stroke = float(sticker.get("strokeWidth", 4))
    stroke_w = 0 if raw_stroke <= 0 else max(2, int(round(raw_stroke * (canvas_h / 720.0) * ss)))
    fill_opacity = max(0.0, min(1.0, float(sticker.get("fillOpacity", 0.12))))
    radius_px = max(0, int(round(float(sticker.get("borderRadius", 10)) * (canvas_h / 720.0) * ss)))
    label_text = str(sticker.get("text") or "").strip()

    stroke_rgba = hex_to_rgba(color_hex, 1.0)
    fill_rgba = hex_to_rgba(color_hex, fill_opacity) if fill_opacity > 0 else None
    text_rgba = hex_to_rgba(text_hex, 1.0)
    is_dark = color_hex.strip().lower() in ("#0f172a", "#000000")
    contrast_outline = (
        stroke_rgba
        if fill_opacity <= 0.1
        else ((255, 255, 255, 220) if is_dark else (15, 23, 42, 215))
    )
    badge_outline = stroke_rgba if fill_opacity <= 0.1 else (255, 255, 255, 235)

    pad = max(stroke_w + 4, 8 * ss)
    box = (pad, pad, W - pad, H - pad)
    x0, y0, x1, y1 = box
    cx, cy = W / 2, H / 2
    bw, bh = max(10, x1 - x0), max(10, y1 - y0)

    if stype == "rect":
        draw.rectangle(
            box,
            fill=fill_rgba,
            outline=stroke_rgba if stroke_w > 0 else None,
            width=stroke_w,
        )
    elif stype == "rect_rounded":
        r = min(radius_px, int(min(bw, bh) * 0.45))
        draw.rounded_rectangle(
            box,
            radius=r,
            fill=fill_rgba,
            outline=stroke_rgba if stroke_w > 0 else None,
            width=stroke_w,
        )
    elif stype == "rect_dashed":
        if fill_rgba is not None:
            draw.rectangle(box, fill=fill_rgba)
        if stroke_w > 0:
            draw_dashed_rect(draw, box, stroke_rgba, stroke_w, ss)
    elif stype == "highlight_box":
        r = min(max(radius_px, 8 * ss), int(min(bw, bh) * 0.35))
        draw.rounded_rectangle(
            box,
            radius=r,
            fill=fill_rgba,
            outline=stroke_rgba if stroke_w > 0 else None,
            width=stroke_w,
        )
    elif stype == "diamond":
        pts = [(cx, y0), (x1, cy), (cx, y1), (x0, cy)]
        if fill_rgba is not None:
            draw.polygon(pts, fill=fill_rgba)
        if stroke_w > 0:
            draw.line(pts + [pts[0]], fill=stroke_rgba, width=stroke_w, joint="curve")
    elif stype == "trapezoid":
        inset = bw * 0.16
        pts = [(x0 + inset, y0), (x1 - inset, y0), (x1, y1), (x0, y1)]
        if fill_rgba is not None:
            draw.polygon(pts, fill=fill_rgba)
        if stroke_w > 0:
            draw.line(pts + [pts[0]], fill=stroke_rgba, width=stroke_w, joint="curve")
    elif stype == "ellipse":
        draw.ellipse(
            box,
            fill=fill_rgba,
            outline=stroke_rgba if stroke_w > 0 else None,
            width=stroke_w,
        )
    elif stype == "blur_box":
        r = min(6 * ss, int(min(bw, bh) * 0.25))
        draw.rounded_rectangle(
            box,
            radius=r,
            fill=fill_rgba,
            outline=stroke_rgba if stroke_w > 0 else None,
            width=stroke_w,
        )
    elif stype == "redact_box":
        r = min(6 * ss, int(min(bw, bh) * 0.25))
        draw.rounded_rectangle(
            box,
            radius=r,
            fill=fill_rgba,
            outline=badge_outline if stroke_w > 0 else None,
            width=stroke_w,
        )
    elif stype == "arrow_right":
        draw_arrow_box(
            draw,
            box,
            [(4, 36), (62, 36), (62, 14), (96, 50), (62, 86), (62, 64), (4, 64)],
            fill_rgba,
            contrast_outline,
            stroke_w,
        )
    elif stype == "arrow_left":
        draw_arrow_box(
            draw,
            box,
            [(96, 36), (38, 36), (38, 14), (4, 50), (38, 86), (38, 64), (96, 64)],
            fill_rgba,
            contrast_outline,
            stroke_w,
        )
    elif stype == "arrow_down":
        draw_arrow_box(
            draw,
            box,
            [(36, 4), (64, 4), (64, 62), (86, 62), (50, 96), (14, 62), (36, 62)],
            fill_rgba,
            contrast_outline,
            stroke_w,
        )
    elif stype == "arrow_up":
        draw_arrow_box(
            draw,
            box,
            [(36, 96), (64, 96), (64, 38), (86, 38), (50, 4), (14, 38), (36, 38)],
            fill_rgba,
            contrast_outline,
            stroke_w,
        )
    elif stype == "arrow_diag":
        draw_arrow_box(
            draw,
            box,
            [(16, 6), (76, 66), (90, 52), (94, 94), (52, 90), (66, 76), (6, 16)],
            fill_rgba,
            contrast_outline,
            stroke_w,
        )
    elif stype == "focus_ring":
        draw.ellipse(
            box,
            fill=fill_rgba,
            outline=stroke_rgba if stroke_w > 0 else None,
            width=stroke_w,
        )
        inset = min(bw, bh) * 0.22
        inner = (x0 + inset, y0 + inset, x1 - inset, y1 - inset)
        if stroke_w > 0:
            draw.ellipse(inner, outline=stroke_rgba, width=max(2, int(stroke_w * 0.7)))
        dot_r = max(4 * ss, int(min(bw, bh) * 0.08))
        draw.ellipse((cx - dot_r, cy - dot_r, cx + dot_r, cy + dot_r), fill=stroke_rgba)
    elif stype == "cursor_click":
        base_r = min(bw, bh) * 0.19
        tip_x0 = x0 + bw * 0.34
        tip_y0 = y0 + bh * 0.34
        if not animated:
            r1 = base_r * 1.25
            r2 = base_r * 0.7
            if stroke_w > 0:
                draw.ellipse((tip_x0 - r1, tip_y0 - r1, tip_x0 + r1, tip_y0 + r1), outline=stroke_rgba, width=stroke_w)
                draw.ellipse((tip_x0 - r2, tip_y0 - r2, tip_x0 + r2, tip_y0 + r2), outline=stroke_rgba, width=max(2, int(stroke_w * 0.65)))
            ptr = [
                (tip_x0, tip_y0),
                (tip_x0 + bw * 0.12, tip_y0 + bh * 0.54),
                (tip_x0 + bw * 0.25, tip_y0 + bh * 0.39),
                (tip_x0 + bw * 0.47, tip_y0 + bh * 0.61),
                (tip_x0 + bw * 0.57, tip_y0 + bh * 0.51),
                (tip_x0 + bw * 0.35, tip_y0 + bh * 0.29),
                (tip_x0 + bw * 0.51, tip_y0 + bh * 0.16),
            ]
            if fill_rgba is not None:
                draw.polygon(ptr, fill=fill_rgba)
            if stroke_w > 0:
                draw.line(ptr + [ptr[0]], fill=badge_outline, width=stroke_w, joint="curve")
        else:
            frames = []
            num_frames = 12
            rotation = float(sticker.get("rotation") or 0.0)
            for fi in range(num_frames):
                f_img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
                fd = ImageDraw.Draw(f_img)
                progress = ((fi / num_frames) + 0.24) % 1.0
                press, (r1_s, r1_a), (r2_s, r2_a) = _cursor_frame_values(progress)

                if stroke_w > 0:
                    if r1_a > 0.03:
                        rr1 = base_r * r1_s
                        c1 = (stroke_rgba[0], stroke_rgba[1], stroke_rgba[2], int(255 * r1_a))
                        fd.ellipse((tip_x0 - rr1, tip_y0 - rr1, tip_x0 + rr1, tip_y0 + rr1), outline=c1, width=max(2, int(stroke_w * 0.95)))
                    if r2_a > 0.03:
                        rr2 = base_r * r2_s
                        c2 = (stroke_rgba[0], stroke_rgba[1], stroke_rgba[2], int(255 * r2_a))
                        fd.ellipse((tip_x0 - rr2, tip_y0 - rr2, tip_x0 + rr2, tip_y0 + rr2), outline=c2, width=max(2, int(stroke_w * 0.7)))

                sc = 1.0 - 0.15 * press
                dx = -bw * 0.025 * press
                dy = -bh * 0.025 * press
                tx = tip_x0 + dx
                ty = tip_y0 + dy
                ptr = [
                    (tx, ty),
                    (tx + bw * 0.12 * sc, ty + bh * 0.54 * sc),
                    (tx + bw * 0.25 * sc, ty + bh * 0.39 * sc),
                    (tx + bw * 0.47 * sc, ty + bh * 0.61 * sc),
                    (tx + bw * 0.57 * sc, ty + bh * 0.51 * sc),
                    (tx + bw * 0.35 * sc, ty + bh * 0.29 * sc),
                    (tx + bw * 0.51 * sc, ty + bh * 0.16 * sc),
                ]
                if fill_rgba is not None:
                    fd.polygon(ptr, fill=fill_rgba)
                if stroke_w > 0:
                    fd.line(ptr + [ptr[0]], fill=badge_outline, width=stroke_w, joint="curve")

                f_resized = f_img.resize((w_px, h_px), Image.Resampling.LANCZOS)
                if abs(rotation) > 0.5:
                    f_resized = f_resized.rotate(-rotation, resample=Image.Resampling.BICUBIC, expand=True)
                frames.append(f_resized)

            frames[0].save(out_path, format="PNG", save_all=True, append_images=frames[1:], duration=100, loop=0)
            final_w, final_h = frames[0].size
            if abs(rotation) > 0.5:
                new_x = int(round(x_px + w_px / 2.0 - final_w / 2.0))
                new_y = int(round(y_px + h_px / 2.0 - final_h / 2.0))
                return (new_x, new_y, final_w, final_h)
            return (x_px, y_px, final_w, final_h)
    elif stype == "hand_tap":
        # Figma-designed vector hand icon scaled cleanly from 128x128 Figma space
        def fxy(fx: float, fy: float):
            return (x0 + (fx / 128.0) * bw, y0 + (fy / 128.0) * bh)

        if stroke_w > 0:
            arc1 = [fxy(35, 21)] + cubic_bezier(fxy(35, 21), fxy(42, 9), fxy(59, 6), fxy(70, 16), 14)
            arc2 = [fxy(43, 28)] + cubic_bezier(fxy(43, 28), fxy(47, 21), fxy(57, 19), fxy(63, 25), 12)
            draw.line(arc1, fill=(stroke_rgba[0], stroke_rgba[1], stroke_rgba[2], 210), width=max(2, int(stroke_w * 1.15)), joint="curve")
            draw.line(arc2, fill=stroke_rgba, width=max(2, int(stroke_w * 1.15)), joint="curve")

        poly = [fxy(65, 115)]
        poly += cubic_bezier(fxy(65, 115), fxy(61, 110), fxy(53, 105), fxy(47, 99), 8)
        poly.append(fxy(29, 80))
        poly += cubic_bezier(fxy(29, 80), fxy(25, 76), fxy(26, 71), fxy(30, 69), 8)
        poly += cubic_bezier(fxy(30, 69), fxy(34, 67), fxy(38, 69), fxy(41, 72), 8)
        poly.append(fxy(49, 80))
        poly.append(fxy(45, 44))
        poly += cubic_bezier(fxy(45, 44), fxy(44, 39), fxy(47, 35), fxy(51, 35), 8)
        poly += cubic_bezier(fxy(51, 35), fxy(56, 34), fxy(59, 38), fxy(60, 43), 8)
        poly.append(fxy(64, 65))
        poly.append(fxy(65, 62))
        poly += cubic_bezier(fxy(65, 62), fxy(66, 57), fxy(70, 55), fxy(74, 56), 8)
        poly += cubic_bezier(fxy(74, 56), fxy(79, 56), fxy(82, 60), fxy(82, 65), 8)
        poly += cubic_bezier(fxy(82, 65), fxy(84, 61), fxy(87, 60), fxy(91, 61), 6)
        poly += cubic_bezier(fxy(91, 61), fxy(95, 62), fxy(97, 65), fxy(97, 69), 6)
        poly += cubic_bezier(fxy(97, 69), fxy(101, 66), fxy(105, 69), fxy(106, 74), 8)
        poly.append(fxy(108, 84))
        poly += cubic_bezier(fxy(108, 84), fxy(109, 92), fxy(105, 99), fxy(101, 104), 8)
        poly.append(fxy(102, 112))
        poly += cubic_bezier(fxy(102, 112), fxy(90, 117), fxy(77, 119), fxy(65, 115), 10)

        if fill_rgba is not None:
            draw.polygon(poly, fill=fill_rgba)
        if stroke_w > 0:
            draw.line(poly + [poly[0]], fill=contrast_outline, width=stroke_w, joint="curve")
            crease_w = max(2, int(stroke_w * 0.85))
            draw.line([fxy(64, 65), fxy(67, 77)], fill=contrast_outline, width=crease_w)
            draw.line([fxy(82, 65), fxy(84, 76)], fill=contrast_outline, width=crease_w)
            draw.line([fxy(97, 69), fxy(98, 78)], fill=contrast_outline, width=crease_w)
    elif stype == "curved_arrow":
        def fxy(fx: float, fy: float):
            return (x0 + (fx / 128.0) * bw, y0 + (fy / 128.0) * bh)

        poly = [fxy(18, 19)]
        poly += cubic_bezier(fxy(18, 19), fxy(61, 14), fxy(91, 40), fxy(98, 77), 16)
        poly.extend([fxy(113, 67), fxy(110, 111), fxy(71, 94), fxy(84, 86)])
        poly += cubic_bezier(fxy(84, 86), fxy(77, 57), fxy(53, 35), fxy(19, 33), 16)
        if fill_rgba is not None:
            draw.polygon(poly, fill=fill_rgba)
        if stroke_w > 0:
            draw.line(poly + [poly[0]], fill=contrast_outline, width=stroke_w, joint="curve")
    elif stype == "swipe_scroll":
        def fxy(fx: float, fy: float):
            return (x0 + (fx / 128.0) * bw, y0 + (fy / 128.0) * bh)

        up_pts = [fxy(64, 10), fxy(80, 26), fxy(70, 26), fxy(70, 34), fxy(58, 34), fxy(58, 26), fxy(48, 26)]
        down_pts = [fxy(58, 94), fxy(70, 94), fxy(70, 102), fxy(80, 102), fxy(64, 118), fxy(48, 102), fxy(58, 102)]
        if fill_rgba is not None:
            draw.polygon(up_pts, fill=fill_rgba)
            draw.polygon(down_pts, fill=fill_rgba)
        if stroke_w > 0:
            draw.line(up_pts + [up_pts[0]], fill=contrast_outline, width=stroke_w, joint="curve")
            draw.line(down_pts + [down_pts[0]], fill=contrast_outline, width=stroke_w, joint="curve")
        pill_box = (fxy(48, 43)[0], fxy(48, 43)[1], fxy(80, 85)[0], fxy(80, 85)[1])
        draw.rounded_rectangle(
            pill_box,
            radius=int(min(pill_box[2] - pill_box[0], pill_box[3] - pill_box[1]) * 0.48),
            fill=fill_rgba,
            outline=contrast_outline if stroke_w > 0 else None,
            width=stroke_w,
        )
    elif stype == "magnifier_badge":
        def fxy(fx: float, fy: float):
            return (x0 + (fx / 128.0) * bw, y0 + (fy / 128.0) * bh)

        handle = [fxy(77, 65), fxy(112, 100)]
        handle += cubic_bezier(fxy(112, 100), fxy(116, 104), fxy(116, 108), fxy(112, 112), 6)
        handle += cubic_bezier(fxy(112, 112), fxy(108, 116), fxy(104, 116), fxy(100, 112), 6)
        handle.append(fxy(65, 77))
        if fill_rgba is not None:
            draw.polygon(handle, fill=fill_rgba)
        if stroke_w > 0:
            draw.line(handle + [handle[0]], fill=contrast_outline, width=stroke_w, joint="curve")

        outer = (fxy(14, 14)[0], fxy(14, 14)[1], fxy(84, 84)[0], fxy(84, 84)[1])
        draw.ellipse(outer, fill=fill_rgba, outline=contrast_outline if stroke_w > 0 else None, width=stroke_w)
        inner = (fxy(25, 25)[0], fxy(25, 25)[1], fxy(73, 73)[0], fxy(73, 73)[1])
        draw.ellipse(inner, fill=(224, 231, 255, 228), outline=contrast_outline if stroke_w > 0 else None, width=max(2, int(stroke_w * 0.8)))
        shine = [fxy(34, 45)] + cubic_bezier(fxy(34, 45), fxy(35, 38), fxy(40, 33), fxy(47, 33), 8)
        draw.line(shine, fill=(255, 255, 255, 240), width=max(3, int(stroke_w * 1.25)), joint="curve")
    elif stype == "bulb_badge":
        def fxy(fx: float, fy: float):
            return (x0 + (fx / 128.0) * bw, y0 + (fy / 128.0) * bh)

        if stroke_w > 0:
            ray_w = max(2, int(stroke_w * 1.15))
            draw.line([fxy(64, 10), fxy(64, 20)], fill=stroke_rgba, width=ray_w)
            draw.line([fxy(30, 21), fxy(37, 28)], fill=stroke_rgba, width=ray_w)
            draw.line([fxy(98, 21), fxy(91, 28)], fill=stroke_rgba, width=ray_w)

        bulb = [fxy(52, 91), fxy(52, 86)]
        bulb += cubic_bezier(fxy(52, 86), fxy(52, 77), fxy(36, 72), fxy(36, 55), 10)
        bulb += cubic_bezier(fxy(36, 55), fxy(36, 39.5), fxy(48.5, 30), fxy(64, 30), 10)
        bulb += cubic_bezier(fxy(64, 30), fxy(79.5, 30), fxy(92, 39.5), fxy(92, 55), 10)
        bulb += cubic_bezier(fxy(92, 55), fxy(92, 72), fxy(76, 77), fxy(76, 86), 10)
        bulb.append(fxy(76, 91))
        if fill_rgba is not None:
            draw.polygon(bulb, fill=fill_rgba)
        if stroke_w > 0:
            draw.line(bulb + [bulb[0]], fill=contrast_outline, width=stroke_w, joint="curve")
            fil_w = max(2, int(stroke_w * 0.9))
            draw.line([fxy(64, 89), fxy(64, 67)], fill=contrast_outline, width=fil_w)
            draw.line([fxy(55, 58), fxy(64, 67), fxy(73, 58)], fill=contrast_outline, width=fil_w, joint="curve")

        cap = [fxy(52, 91), fxy(76, 91), fxy(76, 106)]
        cap += cubic_bezier(fxy(76, 106), fxy(76, 111), fxy(71, 115), fxy(64, 115), 8)
        cap += cubic_bezier(fxy(64, 115), fxy(57, 115), fxy(52, 111), fxy(52, 106), 8)
        draw.polygon(cap, fill=(217, 224, 229, 255))
        if stroke_w > 0:
            draw.line(cap + [cap[0]], fill=contrast_outline, width=stroke_w, joint="curve")
            draw.line([fxy(53, 100), fxy(75, 100)], fill=contrast_outline, width=max(2, int(stroke_w * 0.85)))
    elif stype == "keycap_badge":
        r = int(min(bw, bh) * 0.20)
        base_fill = (0, 0, 0, 230) if is_dark else (15, 23, 42, 145)
        draw.rounded_rectangle(
            (x0, y0 + bh * 0.08, x1, y1),
            radius=r,
            fill=base_fill,
            outline=contrast_outline if stroke_w > 0 else None,
            width=stroke_w,
        )
        face_box = (x0, y0, x1, y0 + bh * 0.82)
        draw.rounded_rectangle(
            face_box,
            radius=r,
            fill=fill_rgba,
            outline=badge_outline if stroke_w > 0 else None,
            width=stroke_w,
        )
        if label_text:
            kb_font_sz = explicit_font_px if explicit_font_px is not None else int(max(12 * ss, min((bh * 0.78) * 0.48, bw * 0.24)))
            draw_centered_text(draw, face_box, label_text, text_rgba, kb_font_sz, outline_rgba=None)
        label_text = ""
    elif stype in ("step_badge", "callout_label"):
        r = int(min(bw, bh) * 0.46) if stype == "step_badge" else min(max(radius_px, 10 * ss), int(min(bw, bh) * 0.3))
        draw.rounded_rectangle(
            box,
            radius=r,
            fill=fill_rgba,
            outline=badge_outline if stroke_w > 0 else None,
            width=stroke_w,
        )
    elif stype == "speech_bubble":
        body_bottom = y1 - bh * 0.22
        r = min(max(radius_px, 10 * ss), int(min(bw, body_bottom - y0) * 0.35))
        tail = [
            (x0 + bw * 0.22, body_bottom),
            (x0 + bw * 0.14, y1),
            (x0 + bw * 0.38, body_bottom),
        ]
        draw.rounded_rectangle(
            (x0, y0, x1, body_bottom),
            radius=r,
            fill=fill_rgba,
            outline=badge_outline if stroke_w > 0 else None,
            width=stroke_w,
        )
        if fill_rgba is not None:
            draw.polygon(tail, fill=fill_rgba)
        if stroke_w > 0:
            draw.line([tail[0], tail[1], tail[2]], fill=badge_outline, width=stroke_w, joint="curve")
        if label_text:
            bubble_font_sz = explicit_font_px if explicit_font_px is not None else int((body_bottom - y0) * 0.38)
            draw_centered_text(draw, (x0, y0, x1, body_bottom), label_text, text_rgba, bubble_font_sz, outline_rgba=None)
        label_text = ""
    elif stype == "check_badge":
        draw.ellipse(
            box,
            fill=fill_rgba,
            outline=badge_outline if stroke_w > 0 else None,
            width=stroke_w,
        )
        pts = [(x0 + bw * 0.26, cy + bh * 0.02), (x0 + bw * 0.43, cy + bh * 0.20), (x0 + bw * 0.75, cy - bh * 0.20)]
        draw.line(pts, fill=text_rgba, width=max(4, int(min(bw, bh) * 0.12)), joint="curve")
    elif stype == "cross_badge":
        draw.ellipse(
            box,
            fill=fill_rgba,
            outline=badge_outline if stroke_w > 0 else None,
            width=stroke_w,
        )
        m = min(bw, bh) * 0.27
        w_line = max(4, int(min(bw, bh) * 0.11))
        draw.line([(cx - m, cy - m), (cx + m, cy + m)], fill=text_rgba, width=w_line)
        draw.line([(cx + m, cy - m), (cx - m, cy + m)], fill=text_rgba, width=w_line)
    elif stype == "warning_badge":
        pts = [(cx, y0), (x1, y1), (x0, y1)]
        if fill_rgba is not None:
            draw.polygon(pts, fill=fill_rgba)
        if stroke_w > 0:
            draw.line(pts + [pts[0]], fill=badge_outline, width=stroke_w, joint="curve")
        if label_text:
            warn_font_sz = explicit_font_px if explicit_font_px is not None else int(bh * 0.48)
            draw_centered_text(draw, (x0, y0 + bh * 0.2, x1, y1), label_text, text_rgba, warn_font_sz, outline_rgba=None)
        label_text = ""
    elif stype in ("tip_badge", "star_badge"):
        if stype == "star_badge":
            outer_r = min(bw, bh) * 0.48
            inner_r = outer_r * 0.44
            star_pts = []
            for i in range(10):
                ang = math.radians(-90 + i * 36)
                r_cur = outer_r if i % 2 == 0 else inner_r
                star_pts.append((cx + r_cur * math.cos(ang), cy + r_cur * math.sin(ang)))
            if fill_rgba is not None:
                draw.polygon(star_pts, fill=fill_rgba)
            if stroke_w > 0:
                draw.line(star_pts + [star_pts[0]], fill=badge_outline, width=stroke_w, joint="curve")
        else:
            r = int(min(bw, bh) * 0.35)
            draw.rounded_rectangle(
                box,
                radius=r,
                fill=fill_rgba,
                outline=badge_outline if stroke_w > 0 else None,
                width=stroke_w,
            )

    if label_text:
        font_sz = explicit_font_px if explicit_font_px is not None else int(max(12 * ss, min(bh * 0.42, bw * 0.24)))
        outline = None if stype in ("step_badge", "callout_label", "tip_badge", "redact_box", "blur_box") else (15, 23, 42, 200)
        draw_centered_text(draw, box, label_text, text_rgba, font_sz, outline_rgba=outline)

    # Downsample 3x -> 1x with LANCZOS for silky-smooth anti-aliasing
    img = img.resize((w_px, h_px), Image.Resampling.LANCZOS)

    rotation = float(sticker.get("rotation") or 0.0)
    if abs(rotation) > 0.5:
        rotated = img.rotate(-rotation, resample=Image.Resampling.BICUBIC, expand=True)
        new_w, new_h = rotated.size
        cx_px = x_px + w_px / 2.0
        cy_px = y_px + h_px / 2.0
        new_x = int(round(cx_px - new_w / 2.0))
        new_y = int(round(cy_px - new_h / 2.0))
        rotated.save(out_path, "PNG")
        return (new_x, new_y, new_w, new_h)

    img.save(out_path, "PNG")
    return (x_px, y_px, w_px, h_px)


def main() -> int:
    raw = sys.stdin.buffer.read().decode("utf-8-sig")
    payload = json.loads(raw)
    canvas_w = int(payload["canvasWidth"])
    canvas_h = int(payload["canvasHeight"])
    out_dir = payload["outDir"]
    stickers = payload.get("stickers") or []

    os.makedirs(out_dir, exist_ok=True)
    rendered = []
    for idx, st in enumerate(stickers):
        sid = str(st.get("id") or idx)
        safe_id = "".join(c for c in sid if c.isalnum() or c in "-_") or str(idx)
        png_path = os.path.join(out_dir, f"sticker_{idx + 1:03d}_{safe_id}.png")
        is_animated = str(st.get("type") or "") == "cursor_click"
        x_px, y_px, img_w, img_h = render_sticker_png(st, canvas_w, canvas_h, png_path, animated=is_animated)
        rendered.append(
            {
                "id": st.get("id"),
                "index": idx + 1,
                "pngPath": os.path.abspath(png_path),
                "xPx": x_px,
                "yPx": y_px,
                "width": img_w,
                "height": img_h,
                "isAnimated": is_animated,
                "blurAmount": float(st.get("blurAmount") or 14),
                "startSec": float(st.get("startSec", 0)),
                "endSec": float(st.get("endSec", 5)),
                "rotation": float(st.get("rotation", 0)),
                "type": st.get("type"),
                "text": st.get("text", ""),
            }
        )

    sys.stdout.buffer.write(json.dumps({"rendered": rendered}).encode("utf-8"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
