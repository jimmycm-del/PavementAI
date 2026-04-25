/**
 * Client-side frame extraction using HTML5 Video + Canvas API.
 * Extracts frames from a video file directly in the browser,
 * avoiding the need to upload the full video to the server.
 */

export interface ExtractedFrame {
  /** JPEG blob of the frame */
  blob: Blob;
  /** Base64-encoded JPEG (without data URI prefix) */
  base64: string;
  /** Frame index (0-based) */
  frameIdx: number;
  /** Timestamp in seconds */
  timestampSec: number;
  /** Size of the JPEG blob in bytes */
  sizeBytes: number;
}

export interface VideoMetadata {
  durationSec: number;
  width: number;
  height: number;
  resolution: string;
}

export interface ExtractionProgress {
  phase: "loading" | "extracting" | "done";
  currentFrame: number;
  totalFrames: number;
  percent: number;
  message: string;
}

type ProgressCallback = (progress: ExtractionProgress) => void;

const FRAME_WIDTH = 224;
const FRAME_HEIGHT = 224;
const JPEG_QUALITY = 0.7;

/**
 * Get video metadata using HTML5 Video element
 */
export async function getVideoMetadata(
  file: File
): Promise<VideoMetadata> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;

    const url = URL.createObjectURL(file);
    video.src = url;

    video.onloadedmetadata = () => {
      resolve({
        durationSec: video.duration,
        width: video.videoWidth,
        height: video.videoHeight,
        resolution: `${video.videoWidth}x${video.videoHeight}`,
      });
      URL.revokeObjectURL(url);
    };

    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not load video. The format may not be supported by your browser."));
    };

    // Timeout after 30 seconds
    setTimeout(() => {
      URL.revokeObjectURL(url);
      reject(new Error("Video loading timed out."));
    }, 30000);
  });
}

/**
 * Extract frames from a video file using HTML5 Video + Canvas.
 * This runs entirely in the browser — no upload needed.
 */
export async function extractFrames(
  file: File,
  maxFrames: number = 6,
  onProgress?: ProgressCallback
): Promise<{ frames: ExtractedFrame[]; metadata: VideoMetadata }> {
  // Step 1: Load video and get metadata
  onProgress?.({
    phase: "loading",
    currentFrame: 0,
    totalFrames: maxFrames,
    percent: 0,
    message: "Loading video...",
  });

  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;

  const url = URL.createObjectURL(file);
  video.src = url;

  // Wait for video to be loaded enough to seek
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error("Could not load video for frame extraction."));
    setTimeout(() => reject(new Error("Video loading timed out.")), 60000);
  });

  const duration = video.duration;
  const width = video.videoWidth;
  const height = video.videoHeight;

  if (!duration || duration <= 0) {
    URL.revokeObjectURL(url);
    throw new Error("Could not determine video duration.");
  }

  if (duration > 600) {
    URL.revokeObjectURL(url);
    throw new Error("Video too long. Maximum 10 minutes allowed.");
  }

  const metadata: VideoMetadata = {
    durationSec: duration,
    width,
    height,
    resolution: `${width}x${height}`,
  };

  // Calculate frame timestamps — evenly spaced across the video
  const frameCount = Math.min(maxFrames, Math.max(1, Math.floor(duration)));
  const timestamps: number[] = [];

  if (frameCount === 1) {
    timestamps.push(Math.min(duration * 0.5, duration - 0.1));
  } else {
    const interval = duration / (frameCount + 1);
    for (let i = 1; i <= frameCount; i++) {
      const t = interval * i;
      timestamps.push(Math.min(t, duration - 0.1));
    }
  }

  // Step 2: Extract frames
  const canvas = document.createElement("canvas");
  canvas.width = FRAME_WIDTH;
  canvas.height = FRAME_HEIGHT;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;

  const frames: ExtractedFrame[] = [];

  for (let i = 0; i < timestamps.length; i++) {
    onProgress?.({
      phase: "extracting",
      currentFrame: i,
      totalFrames: timestamps.length,
      percent: Math.round((i / timestamps.length) * 100),
      message: `Extracting frame ${i + 1} of ${timestamps.length}...`,
    });

    const timestamp = timestamps[i];

    try {
      // Seek to timestamp
      await seekTo(video, timestamp);

      // Draw frame on canvas
      ctx.drawImage(video, 0, 0, FRAME_WIDTH, FRAME_HEIGHT);

      // Convert to JPEG blob
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => {
            if (b) resolve(b);
            else reject(new Error("Canvas toBlob returned null"));
          },
          "image/jpeg",
          JPEG_QUALITY
        );
      });

      // Also get base64 for direct use
      const base64 = await blobToBase64(blob);

      frames.push({
        blob,
        base64,
        frameIdx: i,
        timestampSec: timestamp,
        sizeBytes: blob.size,
      });

      console.log(
        `[FRAME-EXTRACTOR] Frame ${i}: t=${timestamp.toFixed(1)}s, size=${blob.size}B`
      );
    } catch (err) {
      console.error(`[FRAME-EXTRACTOR] Frame ${i} extraction failed:`, err);
      // Skip failed frames
    }
  }

  // Cleanup
  URL.revokeObjectURL(url);
  video.removeAttribute("src");
  video.load();

  onProgress?.({
    phase: "done",
    currentFrame: frames.length,
    totalFrames: timestamps.length,
    percent: 100,
    message: `Extracted ${frames.length} frames successfully.`,
  });

  if (frames.length === 0) {
    throw new Error("Could not extract any frames from the video. The format may not be supported.");
  }

  return { frames, metadata };
}

/**
 * Seek video to a specific timestamp and wait for the seek to complete
 */
function seekTo(video: HTMLVideoElement, timestamp: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      // Small delay to ensure frame is rendered
      setTimeout(resolve, 50);
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Seek to ${timestamp}s failed`));
    };
    const cleanup = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };

    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    video.currentTime = timestamp;

    // Timeout for seek
    setTimeout(() => {
      cleanup();
      resolve(); // Don't fail, just continue with whatever frame we have
    }, 5000);
  });
}

/**
 * Convert a Blob to base64 string (without data URI prefix)
 */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUri = reader.result as string;
      // Remove "data:image/jpeg;base64," prefix
      const base64 = dataUri.split(",")[1];
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Create a thumbnail (smaller version) from a frame blob
 */
export async function createThumbnail(
  blob: Blob,
  thumbWidth: number = 80,
  thumbHeight: number = 80
): Promise<string> {
  const img = new Image();
  const url = URL.createObjectURL(blob);

  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Failed to load image for thumbnail"));
    img.src = url;
  });

  const canvas = document.createElement("canvas");
  canvas.width = thumbWidth;
  canvas.height = thumbHeight;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0, thumbWidth, thumbHeight);

  URL.revokeObjectURL(url);

  return canvas.toDataURL("image/jpeg", 0.5).split(",")[1];
}
