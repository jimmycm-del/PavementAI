#!/usr/bin/env python3
"""Video frame extraction script - called by Next.js API routes via child_process"""

import cv2
import base64
import json
import sys
import os

def extract_frames(video_path, fps=2, max_frames=40, max_width=640, max_height=360):
    """Extract frames optimized for NIM API (max ~20MB payload per frame).
    NVIDIA NIM limit is ~33MB total payload, so we keep frames small."""
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return {"error": f"Cannot open video: {video_path}"}
    
    original_fps = cap.get(cv2.CAP_PROP_FPS)
    total_frames_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration = total_frames_count / original_fps if original_fps > 0 else 0
    
    # Cap at max_frames to control API costs and payload size
    max_frames = min(max_frames, 40)
    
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
    
    frames = []
    for idx, frame_idx in enumerate(frame_indices[:max_frames]):
        cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
        ret, frame = cap.read()
        if not ret:
            continue
        
        timestamp = frame_idx / original_fps if original_fps > 0 else idx / fps
        
        # Resize for NIM API - 640x360 max to keep payload under 33MB
        h, w = frame.shape[:2]
        if w > max_width or h > max_height:
            scale = min(max_width / w, max_height / h)
            new_w, new_h = int(w * scale), int(h * scale)
            frame = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_AREA)
        
        # Quality 55 keeps each frame ~30-50KB base64 (vs ~200KB+ at quality 85)
        _, buf = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, 55])
        b64 = base64.b64encode(buf).decode('utf-8')
        
        # Thumbnail for gallery display
        thumb_h, thumb_w = frame.shape[:2]
        thumb_scale = 320 / thumb_w
        thumb = cv2.resize(frame, (320, int(thumb_h * thumb_scale)), interpolation=cv2.INTER_AREA)
        _, thumb_buf = cv2.imencode('.jpg', thumb, [cv2.IMWRITE_JPEG_QUALITY, 60])
        thumb_b64 = base64.b64encode(thumb_buf).decode('utf-8')
        
        frames.append({
            "timestamp": timestamp,
            "base64_jpg": b64,
            "frame_idx": idx,
            "thumbnail_b64": thumb_b64
        })
    
    cap.release()
    return {"frames": frames, "total": len(frames)}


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
        fps = int(sys.argv[3]) if len(sys.argv) > 3 else 2
        result = extract_frames(video_path, fps)
        print(json.dumps(result))
    elif command == "metadata":
        result = get_video_metadata(video_path)
        print(json.dumps(result))
    else:
        print(json.dumps({"error": f"Unknown command: {command}"}))
