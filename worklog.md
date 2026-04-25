# Worklog

---
Task ID: 1
Agent: Main
Task: Fix EntityTooLarge error (33MB payload limit) when sending frames to NVIDIA NIM API

Work Log:
- Analyzed the root cause: frames were being sent to NVIDIA NIM API with base64 payloads exceeding the 33MB limit
- Previous fix (100KB per frame limit) was insufficient because: (a) Python script had a truncation bug that corrupted base64, (b) no server-side re-encoding safety net existed
- Rewrote `src/lib/nim-client.ts` with sharp-based re-encoding pipeline:
  - Added `reEncodeFrame()` function that decodes base64 → sharp resize (224px) → JPEG re-encode at quality 25 → back to base64
  - Progressive compression: tries 224px/25q → 192px/20q → 160px/15q → 128px/10q → 96px/8q → 64px/5q
  - On EntityTooLarge from API, re-encodes even more aggressively (10KB target) and retries
  - Removed fallback to `nvidia/llama-3.2-90b-vision-instruct` which may have different limits
  - Reduced NIM_PAYLOAD_LIMIT from 20MB to 5MB for extra safety
  - MAX_FRAME_BASE64 reduced from 100KB to 50KB
- Updated `scripts/video_processor.py`:
  - Reduced max resolution from 320x180 to 224x224
  - Reduced max frames from 10 to 8
  - Reduced MAX_BASE64_SIZE from 100KB to 50KB
  - Fixed truncation bug (line 42) that produced invalid base64 — now always returns valid base64
  - Reduced start_quality from 30 to 20
- Updated `.env`:
  - Removed FALLBACK_VLM (was nvidia/llama-3.2-90b-vision-instruct)
  - MAX_FRAMES_PER_SESSION reduced from 10 to 8
  - MAX_FRAME_BASE64_KB reduced from 100 to 50
- Updated stream route: maxFrames capped at 8

Stage Summary:
- Sharp re-encoding guarantees frames are tiny before sending to NVIDIA API
- Even if Python produces oversized frames, the Node.js side will re-encode them
- EntityTooLarge errors now trigger automatic re-compression with retry
- All code compiles cleanly (lint passes)
- Dev server is healthy and running
