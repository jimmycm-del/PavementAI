#!/usr/bin/env python3
"""Video frame extraction script - called by Next.js API routes via child_process

Key design:
- Saves frame JPEGs to disk (NOT base64 in stdout — that was causing EntityTooLarge)
- Returns minimal JSON with file paths and metadata
- Each frame is aggressively compressed: 224x224 max, JPEG quality 15-25
- Maximum 8 frames per session
- Thumbnails saved as separate tiny files
"""

import cv2
import base64
import json
import sys
import os

# Conservative limits
MAX_BASE64_SIZE = 30 * 1024  # 30KB per frame base64
MAX_FRAMES = 8
MAX_WIDTH = 224
MAX_HEIGHT = 224


def compress_frame_to_target(frame, max_size_bytes=MAX_BASE64_SIZE, start_quality=20):
    """Aggressively compress frame until base64 is under max_size_bytes."""
    quality = start_quality
    while quality >= 5:
        _, buf = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
        b64 = base64.b64encode(buf).decode('utf-8')
        if len(b64) <= max_size_bytes:
            return buf, b64
        quality -= 5

    # If still too large, halve the resolution and try again
    h, w = frame.shape[:2]
    if w <= 32 or h <= 32:
        _, buf = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, 5])
        b64 = base64.b64encode(buf).decode('utf-8')
        return buf, b64
    small = cv2.resize(frame, (w // 2, h // 2), interpolation=cv2.INTER_AREA)
    return compress_frame_to_target(small, max_size_bytes, 20)


def extract_frames(video_path, output_dir, fps=1, max_frames=8):
    """Extract frames and save to disk. Returns JSON with file paths."""
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return {"error": f"Cannot open video: {video_path}"}

    original_fps = cap.get(cv2.CAP_PROP_FPS)
    total_frames_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration = total_frames_count / original_fps if original_fps > 0 else 0

    max_frames = min(max_frames, MAX_FRAMES)

    if duration > 0:
        estimated_frames = int(duration * fps)
        if estimated_frames > max_frames:
            sample_interval = total_frames_count / max_frames
            frame_indices = [int(i * sample_interval) for i in range(max_frames)]
        else:
            frame_skip = max(1, int(original_fps / fps))
            frame_indices = list(range(0, total_frames_count, frame_skip))
    else:
        frame_skip = max(1, int(original_fps / fps)) if original_fps > 0 else 1
        frame_indices = list(range(0, total_frames_count, frame_skip))

    # Create output directory
    frames_dir = os.path.join(output_dir, "frames")
    thumbs_dir = os.path.join(output_dir, "thumbs")
    os.makedirs(frames_dir, exist_ok=True)
    os.makedirs(thumbs_dir, exist_ok=True)

    frames = []
    total_b64_size = 0

    for idx, frame_idx in enumerate(frame_indices[:max_frames]):
        cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
        ret, frame = cap.read()
        if not ret:
            continue

        timestamp = frame_idx / original_fps if original_fps > 0 else idx / fps

        # Resize to small resolution FIRST
        h, w = frame.shape[:2]
        if w > MAX_WIDTH or h > MAX_HEIGHT:
            scale = min(MAX_WIDTH / w, MAX_HEIGHT / h)
            new_w, new_h = int(w * scale), int(h * scale)
            frame = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_AREA)

        # Compress to fit under size limit
        buf, b64 = compress_frame_to_target(frame, MAX_BASE64_SIZE, 20)
        b64_size = len(b64)

        # Skip if still too large
        if b64_size > MAX_BASE64_SIZE:
            print(f"[SKIP] Frame {idx} still {b64_size//1024}KB after compression, skipping", file=sys.stderr)
            continue

        total_b64_size += b64_size

        # Save frame JPEG to disk
        frame_filename = f"frame_{idx:03d}.jpg"
        frame_path = os.path.join(frames_dir, frame_filename)
        with open(frame_path, 'wb') as f:
            f.write(buf)

        # Create and save thumbnail
        thumb_h, thumb_w = frame.shape[:2]
        thumb_scale = min(120 / thumb_w, 1.0)
        thumb_w2 = int(thumb_w * thumb_scale)
        thumb_h2 = int(thumb_h * thumb_scale)
        thumb = cv2.resize(frame, (thumb_w2, thumb_h2), interpolation=cv2.INTER_AREA)
        _, thumb_buf = cv2.imencode('.jpg', thumb, [cv2.IMWRITE_JPEG_QUALITY, 25])
        thumb_filename = f"thumb_{idx:03d}.jpg"
        thumb_path = os.path.join(thumbs_dir, thumb_filename)
        with open(thumb_path, 'wb') as f:
            f.write(thumb_buf)

        # Also keep a tiny base64 thumbnail for DB storage
        thumb_b64 = base64.b64encode(thumb_buf).decode('utf-8')

        frames.append({
            "timestamp": round(timestamp, 2),
            "frame_idx": idx,
            "frame_path": frame_path,
            "thumb_path": thumb_path,
            "thumb_b64": thumb_b64,
            "size_kb": b64_size // 1024,
            "file_size_bytes": len(buf),
        })

        print(f"[FRAME] idx={idx} frame_idx={frame_idx} t={timestamp:.1f}s b64_size={b64_size//1024}KB file_size={len(buf)//1024}KB", file=sys.stderr)

    cap.release()

    total_size_mb = total_b64_size / (1024 * 1024)
    print(f"[EXTRACT] Total frames: {len(frames)}, total base64: {total_size_mb:.2f}MB", file=sys.stderr)

    return {
        "frames": frames,
        "total": len(frames),
        "total_size_mb": round(total_size_mb, 2),
        "frames_dir": frames_dir,
        "thumbs_dir": thumbs_dir,
    }


def get_video_metadata(video_path):
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return {"error": f"Cannot open video: {video_path}"}

    fps = cap.get(cv2.CAP_PROP_FPS)
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    duration = total_frames / fps if fps > 0 else 0
    cap.release()

    file_size_mb = os.path.getsize(video_path) / (1024 * 1024)

    codec = None
    try:
        import subprocess
        result = subprocess.run(
            ['ffprobe', '-v', 'error', '-select_streams', 'v:0',
             '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', video_path],
            capture_output=True, text=True, timeout=10
        )
        codec = result.stdout.strip() or None
    except Exception:
        pass

    return {
        "duration_sec": duration,
        "fps": fps,
        "resolution": f"{width}x{height}",
        "file_size_mb": file_size_mb,
        "codec": codec
    }


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(json.dumps({"error": "Usage: script.py <command> <video_path> [args...]"}))
        sys.exit(1)

    command = sys.argv[1]
    video_path = sys.argv[2]

    if command == "extract_frames":
        output_dir = sys.argv[3] if len(sys.argv) > 3 else "/tmp/pavement-sessions"
        fps = int(sys.argv[4]) if len(sys.argv) > 4 else 1
        max_frames = int(sys.argv[5]) if len(sys.argv) > 5 else 8
        result = extract_frames(video_path, output_dir, fps, max_frames)
        print(json.dumps(result))
    elif command == "metadata":
        result = get_video_metadata(video_path)
        print(json.dumps(result))
    else:
        print(json.dumps({"error": f"Unknown command: {command}"}))
