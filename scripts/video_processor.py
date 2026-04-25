#!/usr/bin/env python3
"""Video frame extraction script - called by Next.js API routes via child_process

Key constraints:
- NVIDIA NIM API has a 33MB (33554432 bytes) payload limit
- Each frame is sent individually, but base64 + JSON overhead adds ~33%
- We enforce a hard limit of 150KB per base64 frame to stay well under the limit
- Maximum 15 frames per session for safety
"""

import cv2
import base64
import json
import sys
import os

# Conservative limit: 150KB per frame in base64
# This ensures even with JSON overhead, a single frame payload is well under 1MB
MAX_BASE64_SIZE = 150 * 1024  # 150KB

def compress_frame_to_target(frame, max_size_bytes=MAX_BASE64_SIZE, start_quality=35):
    """Aggressively compress frame until base64 is under max_size_bytes.
    Iteratively reduces quality and resolution until target is met."""
    quality = start_quality
    while quality >= 10:
        _, buf = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
        b64_size = len(base64.b64encode(buf).decode('utf-8'))
        if b64_size <= max_size_bytes:
            return base64.b64encode(buf).decode('utf-8')
        quality -= 5
    
    # If still too large, halve the resolution and try again
    h, w = frame.shape[:2]
    if w <= 64 or h <= 64:
        # Image is already tiny, just return what we have at lowest quality
        _, buf = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, 10])
        return base64.b64encode(buf).decode('utf-8')
    small = cv2.resize(frame, (w // 2, h // 2), interpolation=cv2.INTER_AREA)
    return compress_frame_to_target(small, max_size_bytes, 35)


def extract_frames(video_path, fps=1, max_frames=15, max_width=448, max_height=252):
    """Extract frames aggressively optimized for NIM API.
    - Max 15 frames per session
    - 448x252 resolution max (16:9 safe)
    - Auto-compress until each frame < 150KB base64
    - This guarantees we never hit NVIDIA's 33MB payload limit"""
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return {"error": f"Cannot open video: {video_path}"}
    
    original_fps = cap.get(cv2.CAP_PROP_FPS)
    total_frames_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration = total_frames_count / original_fps if original_fps > 0 else 0
    
    max_frames = min(max_frames, 15)  # Hard cap at 15 frames
    
    if duration > 0:
        estimated_frames = int(duration * fps)
        if estimated_frames > max_frames:
            # Sample evenly across the video
            sample_interval = total_frames_count / max_frames
            frame_indices = [int(i * sample_interval) for i in range(max_frames)]
        else:
            frame_skip = max(1, int(original_fps / fps))
            frame_indices = list(range(0, total_frames_count, frame_skip))
    else:
        frame_skip = max(1, int(original_fps / fps)) if original_fps > 0 else 1
        frame_indices = list(range(0, total_frames_count, frame_skip))
    
    frames = []
    total_b64_size = 0
    
    for idx, frame_idx in enumerate(frame_indices[:max_frames]):
        cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
        ret, frame = cap.read()
        if not ret:
            continue
        
        timestamp = frame_idx / original_fps if original_fps > 0 else idx / fps
        
        # Resize to small resolution
        h, w = frame.shape[:2]
        if w > max_width or h > max_height:
            scale = min(max_width / w, max_height / h)
            new_w, new_h = int(w * scale), int(h * scale)
            frame = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_AREA)
        
        # Auto-compress to fit under size limit
        b64 = compress_frame_to_target(frame, MAX_BASE64_SIZE, 35)
        b64_size = len(b64)
        total_b64_size += b64_size
        
        # Thumbnail for gallery (separate, much smaller)
        thumb_h, thumb_w = frame.shape[:2]
        thumb_scale = min(200 / thumb_w, 1.0)
        thumb_w2 = int(thumb_w * thumb_scale)
        thumb_h2 = int(thumb_h * thumb_scale)
        thumb = cv2.resize(frame, (thumb_w2, thumb_h2), interpolation=cv2.INTER_AREA)
        _, thumb_buf = cv2.imencode('.jpg', thumb, [cv2.IMWRITE_JPEG_QUALITY, 40])
        thumb_b64 = base64.b64encode(thumb_buf).decode('utf-8')
        
        frames.append({
            "timestamp": round(timestamp, 2),
            "base64_jpg": b64,
            "frame_idx": idx,
            "thumbnail_b64": thumb_b64,
            "size_kb": b64_size // 1024
        })
        
        print(f"[FRAME] idx={idx} frame_idx={frame_idx} t={timestamp:.1f}s b64_size={b64_size // 1024}KB", file=sys.stderr)
    
    cap.release()
    
    total_size_mb = total_b64_size / (1024 * 1024)
    print(f"[EXTRACT] Total frames: {len(frames)}, total base64: {total_size_mb:.2f}MB", file=sys.stderr)
    
    return {
        "frames": frames,
        "total": len(frames),
        "total_size_mb": round(total_size_mb, 2)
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
        fps = int(sys.argv[3]) if len(sys.argv) > 3 else 1
        max_frames = int(sys.argv[4]) if len(sys.argv) > 4 else 15
        result = extract_frames(video_path, fps, max_frames)
        print(json.dumps(result))
    elif command == "metadata":
        result = get_video_metadata(video_path)
        print(json.dumps(result))
    else:
        print(json.dumps({"error": f"Unknown command: {command}"}))
