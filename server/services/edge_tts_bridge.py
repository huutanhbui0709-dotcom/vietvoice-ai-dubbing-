import asyncio
import json
import os
import re
import sys
import edge_tts


def split_in_half_vn(text: str) -> list[str]:
    """Split a chunk cleanly near its midpoint on a sentence boundary."""
    cleaned = re.sub(r"\s+", " ", text).strip()
    sentences = [s.strip() for s in re.split(r"(?<=[.!?…;])\s+", cleaned) if s.strip()]
    if len(sentences) <= 1:
        clauses = [c.strip() for c in re.split(r"(?<=[,:—–-])\s+", cleaned) if c.strip()]
        if len(clauses) <= 1:
            return [cleaned]
        mid = len(clauses) // 2
        return [" ".join(clauses[:mid]), " ".join(clauses[mid:])]

    target = len(cleaned) // 2
    best_idx = 1
    best_diff = len(cleaned)
    acc = 0
    for i in range(1, len(sentences)):
        acc += len(sentences[i - 1]) + 1
        diff = abs(acc - target)
        if diff < best_diff:
            best_diff = diff
            best_idx = i
    return [" ".join(sentences[:best_idx]), " ".join(sentences[best_idx:])]


async def fetch_audio_bytes(text: str, voice: str, max_attempts: int = 6) -> bytes:
    last_err = None
    delays = [0.5, 1.0, 1.5, 2.0, 3.0]
    for attempt in range(max_attempts):
        try:
            chunks: list[bytes] = []
            comm = edge_tts.Communicate(text=text, voice=voice)
            async for msg in comm.stream():
                if msg["type"] == "audio":
                    chunks.append(msg["data"])
            audio = b"".join(chunks)
            if len(audio) >= 64:
                return audio
            last_err = RuntimeError("Empty audio received from Edge TTS")
        except Exception as exc:
            last_err = exc
        if attempt < len(delays):
            await asyncio.sleep(delays[attempt])
    raise last_err


async def synthesize_resilient(text: str, voice: str, depth: int = 0) -> bytes:
    try:
        return await fetch_audio_bytes(text, voice, max_attempts=6)
    except Exception:
        if depth >= 2 or len(text) < 160:
            raise
        halves = split_in_half_vn(text)
        if len(halves) <= 1:
            raise
        parts: list[bytes] = []
        for h in halves:
            parts.append(await synthesize_resilient(h, voice, depth + 1))
            await asyncio.sleep(0.25)
        return b"".join(parts)


async def synthesize(text: str, voice: str, out_path: str) -> None:
    cleaned = text.strip()
    if not cleaned:
        raise ValueError("Empty text")

    final_bytes = await synthesize_resilient(cleaned, voice, depth=0)
    tmp_path = f"{out_path}.tmp"
    with open(tmp_path, "wb") as f:
        f.write(final_bytes)
    os.replace(tmp_path, out_path)


def main() -> int:
    raw = sys.stdin.buffer.read().decode("utf-8-sig")
    payload = json.loads(raw)
    text = payload["text"]
    voice = payload.get("voice", "vi-VN-HoaiMyNeural")
    out_path = payload["outPath"]

    asyncio.run(synthesize(text, voice, out_path))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
