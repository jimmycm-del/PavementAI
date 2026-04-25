import cv2
import base64
import os
import subprocess
from dataclasses import dataclass
from typing import Optional


@dataclass
class FrameData:
    timestamp: float
    base64_jpg: str
    frame_idx: int
    thumbnail_b64: str


class VideoProcessor:
    def __init__(self, max_frames=60, target_fps=2, max_resolution=(1024, 576)):
        self.max_frames = max_frames
        self.target_fps = target_fps
        self.max_resolution = max_resolution

    def extract_frames(self, video_path: str, fps: int = 2) -> list[FrameData]:
        """Extract frames from video at specified FPS, resize, and convert to base64"""
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            raise ValueError(f"Cannot open video: {video_path}")

        original_fps = cap.get(cv2.CAP_PROP_FPS)
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        duration = total_frames / original_fps if original_fps > 0 else 0

        # Calculate frame sampling interval
        if duration > 0:
            # If video is long, sample uniformly to get max_frames
            estimated_frames = int(duration * fps)
            if estimated_frames > self.max_frames:
                # Uniform sampling
                sample_interval = total_frames / self.max_frames
                frame_indices = [int(i * sample_interval) for i in range(self.max_frames)]
            else:
                # Sample at target fps
                frame_skip = max(1, int(original_fps / fps))
                frame_indices = list(range(0, total_frames, frame_skip))
        else:
            frame_indices = list(range(0, total_frames, max(1, int(original_fps / fps))))

        frames = []
        for idx, frame_idx in enumerate(frame_indices):
            if len(frames) >= self.max_frames:
                break
            cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
            ret, frame = cap.read()
            if not ret:
                continue

            timestamp = frame_idx / original_fps if original_fps > 0 else idx / fps

            # Resize for analysis (max 1024x576)
            h, w = frame.shape[:2]
            max_w, max_h = self.max_resolution
            if w > max_w or h > max_h:
                scale = min(max_w / w, max_h / h)
                new_w, new_h = int(w * scale), int(h * scale)
                frame = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_AREA)

            # Convert to JPEG base64
            _, buf = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
            b64 = base64.b64encode(buf).decode('utf-8')

            # Create thumbnail (320px wide)
            thumb_h, thumb_w = frame.shape[:2]
            thumb_scale = 320 / thumb_w
            thumb = cv2.resize(frame, (320, int(thumb_h * thumb_scale)), interpolation=cv2.INTER_AREA)
            _, thumb_buf = cv2.imencode('.jpg', thumb, [cv2.IMWRITE_JPEG_QUALITY, 70])
            thumb_b64 = base64.b64encode(thumb_buf).decode('utf-8')

            frames.append(FrameData(
                timestamp=timestamp,
                base64_jpg=b64,
                frame_idx=idx,
                thumbnail_b64=thumb_b64
            ))

        cap.release()
        return frames

    def get_video_metadata(self, video_path: str) -> dict:
        """Get video metadata using cv2 and ffprobe"""
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            raise ValueError(f"Cannot open video: {video_path}")

        fps = cap.get(cv2.CAP_PROP_FPS)
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        duration = total_frames / fps if fps > 0 else 0
        cap.release()

        file_size_mb = os.path.getsize(video_path) / (1024 * 1024)

        # Try to get codec with ffprobe
        codec = None
        try:
            result = subprocess.run(
                ['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                 '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', video_path],
                capture_output=True, text=True, timeout=10
            )
            codec = result.stdout.strip() or None
        except Exception:
            pass

        return {
            'duration_sec': duration,
            'fps': fps,
            'resolution': f"{width}x{height}",
            'file_size_mb': file_size_mb,
            'codec': codec
        }
