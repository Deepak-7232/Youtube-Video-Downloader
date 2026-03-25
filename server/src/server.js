import cors from "cors";
import express from "express";
import ffmpegStatic from "ffmpeg-static";
import { createReadStream, existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import sanitizeFilename from "sanitize-filename";
import ytDlp from "yt-dlp-exec";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, "..");
const clientDist = path.resolve(serverRoot, "..", "client", "dist");
const tempRoot = path.join(os.tmpdir(), "youtube-downloader-studio");

const app = express();
const port = Number(process.env.PORT || 5000);
const clientOrigin = process.env.CLIENT_ORIGIN || "http://localhost:5173";

app.use(
  cors({
    origin: clientOrigin,
  }),
);
app.use(express.json());

const youtubeHosts = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);

function ensureYoutubeUrl(rawUrl) {
  let parsed;

  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Enter a valid URL.");
  }

  if (!youtubeHosts.has(parsed.hostname.toLowerCase())) {
    throw new Error("Only YouTube links are supported.");
  }

  return parsed.toString();
}

function formatDuration(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return "Unknown";
  }

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.floor(totalSeconds % 60);

  if (hours > 0) {
    return [hours, minutes, seconds]
      .map((value, index) => (index === 0 ? String(value) : String(value).padStart(2, "0")))
      .join(":");
  }

  return [minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
}

function formatViews(value) {
  if (!Number.isFinite(value)) {
    return "Hidden";
  }

  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "Size unavailable";
  }

  const units = ["B", "KB", "MB", "GB"];
  let size = bytes;
  let unitIndex = 0;

  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }

  return `${size.toFixed(size >= 100 || unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function sanitizeTitle(value, fallback) {
  const cleaned = sanitizeFilename(value || "");
  return cleaned.trim() || fallback;
}

function sortByBitrateAndSize(left, right) {
  const leftAbr = Number(left.abr || left.asr || 0);
  const rightAbr = Number(right.abr || right.asr || 0);

  if (rightAbr !== leftAbr) {
    return rightAbr - leftAbr;
  }

  return Number(right.filesize || right.filesize_approx || 0) - Number(left.filesize || left.filesize_approx || 0);
}

function normalizeFormats(formats) {
  const seen = new Set();

  return formats
    .filter((format) => format?.format_id && format?.vcodec && format.vcodec !== "none" && format?.ext)
    .filter((format) => {
      if (seen.has(format.format_id)) {
        return false;
      }

      seen.add(format.format_id);
      return true;
    })
    .map((format) => {
      const hasAudio = Boolean(format.acodec && format.acodec !== "none");
      const height = Number(format.height || 0);
      const width = Number(format.width || 0);
      const fps = Number(format.fps || 0);
      const filesize = Number(format.filesize || format.filesize_approx || 0);
      const quality = height > 0 ? `${height}p` : format.format_note || "Unknown";

      return {
        id: String(format.format_id),
        category: "video",
        quality,
        resolution: width > 0 && height > 0 ? `${width} x ${height}` : "Adaptive stream",
        ext: format.ext,
        fps: fps || null,
        sizeLabel: formatFileSize(filesize),
        hasAudio,
        note: format.format_note || (hasAudio ? "Video + audio" : "Video only"),
        dynamicRange: format.dynamic_range || null,
        height,
        sortSize: filesize,
      };
    })
    .sort((left, right) => {
      if (right.height !== left.height) {
        return right.height - left.height;
      }

      if ((right.fps || 0) !== (left.fps || 0)) {
        return (right.fps || 0) - (left.fps || 0);
      }

      return (right.sortSize || 0) - (left.sortSize || 0);
    });
}

function buildAudioOptions(formats) {
  const audioOnlyFormats = formats
    .filter((format) => format?.acodec && format.acodec !== "none" && format?.vcodec === "none")
    .sort(sortByBitrateAndSize);

  if (!audioOnlyFormats.length) {
    return [];
  }

  const bestAudio = audioOnlyFormats[0];
  const bestM4a = audioOnlyFormats.find((format) => format.ext === "m4a");
  const bestAudioSize = Number(bestAudio.filesize || bestAudio.filesize_approx || 0);
  const bestM4aSize = Number(bestM4a?.filesize || bestM4a?.filesize_approx || 0);

  return [
    {
      id: "audio:mp3",
      category: "audio",
      quality: "MP3",
      resolution: "Audio only",
      ext: "mp3",
      fps: null,
      sizeLabel: formatFileSize(bestAudioSize),
      hasAudio: true,
      note: "Converted from the best available audio stream",
      dynamicRange: null,
      height: 0,
      sortSize: bestAudioSize,
    },
    {
      id: "audio:m4a",
      category: "audio",
      quality: "M4A",
      resolution: "Audio only",
      ext: "m4a",
      fps: null,
      sizeLabel: formatFileSize(bestM4aSize || bestAudioSize),
      hasAudio: true,
      note: bestM4a ? "Native audio stream when available" : "Converted from the best available audio stream",
      dynamicRange: null,
      height: 0,
      sortSize: bestM4aSize || bestAudioSize,
    },
  ];
}

async function readVideoInfo(url) {
  const rawResult = await ytDlp(url, {
    dumpSingleJson: true,
    noWarnings: true,
    noCallHome: true,
    noPlaylist: true,
    skipDownload: true,
    preferFreeFormats: false,
    youtubeSkipDashManifest: false,
  });

  const info = typeof rawResult === "string" ? JSON.parse(rawResult) : rawResult;

  if (info?.is_live) {
    throw new Error("Live streams are not supported.");
  }

  return info;
}

function buildDownloadFormatString(info, formatId) {
  const selected = info.formats?.find((format) => String(format.format_id) === String(formatId));

  if (!selected) {
    throw new Error("Selected quality is no longer available.");
  }

  const hasAudio = Boolean(selected.acodec && selected.acodec !== "none");
  return hasAudio ? String(formatId) : `${formatId}+bestaudio/best`;
}

function buildDownloadOptions(info, optionId) {
  if (optionId === "audio:mp3") {
    return {
      ytDlpOptions: {
        format: "bestaudio/best",
        extractAudio: true,
        audioFormat: "mp3",
        audioQuality: "0",
      },
    };
  }

  if (optionId === "audio:m4a") {
    return {
      ytDlpOptions: {
        format: "bestaudio[ext=m4a]/bestaudio/best",
        extractAudio: true,
        audioFormat: "m4a",
        audioQuality: "0",
      },
    };
  }

  const formatId = optionId.startsWith("video:") ? optionId.slice("video:".length) : optionId;
  return {
    ytDlpOptions: {
      format: buildDownloadFormatString(info, formatId),
      mergeOutputFormat: "mp4",
    },
  };
}

async function removeDirectory(targetDirectory) {
  await fs.rm(targetDirectory, {
    force: true,
    recursive: true,
  });
}

async function resolveDownloadedFile(downloadDirectory) {
  const files = await fs.readdir(downloadDirectory);
  const candidate = files.find((file) => !file.endsWith(".part"));

  if (!candidate) {
    throw new Error("Download finished but no output file was found.");
  }

  return path.join(downloadDirectory, candidate);
}

app.get("/api/health", (_request, response) => {
  response.json({ ok: true });
});

app.post("/api/video-info", async (request, response) => {
  try {
    const url = ensureYoutubeUrl(request.body?.url || "");
    const info = await readVideoInfo(url);
    const formats = normalizeFormats(info.formats || []);
    const audioOptions = buildAudioOptions(info.formats || []);

    if (!formats.length && !audioOptions.length) {
      throw new Error("No downloadable formats were found for this link.");
    }

    response.json({
      video: {
        id: info.id,
        url,
        title: info.title || "Untitled video",
        thumbnail: info.thumbnail || "",
        channel: info.channel || info.uploader || "Unknown creator",
        durationLabel: formatDuration(Number(info.duration || 0)),
        viewCountLabel: formatViews(Number(info.view_count || 0)),
        formats,
        audioOptions,
      },
    });
  } catch (error) {
    console.error(error);
    response.status(400).json({
      error: error instanceof Error ? error.message : "Failed to inspect the video.",
    });
  }
});

app.get("/api/download", async (request, response) => {
  const rawUrl = String(request.query.url || "");
  const optionId = String(request.query.optionId || "");
  const legacyFormatId = String(request.query.formatId || "");

  let downloadDirectory = "";

  try {
    const url = ensureYoutubeUrl(rawUrl);
    const selectedOptionId = optionId || (legacyFormatId ? `video:${legacyFormatId}` : "");

    if (!selectedOptionId) {
      throw new Error("Select a download option before downloading.");
    }

    const info = await readVideoInfo(url);
    const { ytDlpOptions } = buildDownloadOptions(info, selectedOptionId);
    const safeTitle = sanitizeTitle(info.title, `video-${info.id || "download"}`);
    const downloadId = crypto.randomUUID();

    downloadDirectory = path.join(tempRoot, downloadId);
    await fs.mkdir(downloadDirectory, { recursive: true });

    const outputTemplate = path.join(downloadDirectory, `${safeTitle}.%(ext)s`);

    await ytDlp(url, {
      ffmpegLocation: ffmpegStatic || undefined,
      noWarnings: true,
      noCallHome: true,
      noPlaylist: true,
      output: outputTemplate,
      windowsFilenames: true,
      ...ytDlpOptions,
    });

    const downloadedFile = await resolveDownloadedFile(downloadDirectory);

    if (!existsSync(downloadedFile)) {
      throw new Error("The downloaded file could not be located.");
    }

    const downloadName = path.basename(downloadedFile);
    const stream = createReadStream(downloadedFile);
    let cleanedUp = false;

    const cleanup = async () => {
      if (cleanedUp || !downloadDirectory) {
        return;
      }

      cleanedUp = true;
      await removeDirectory(downloadDirectory);
    };

    response.setHeader("Content-Type", "application/octet-stream");
    response.setHeader("Content-Disposition", `attachment; filename="${downloadName}"`);

    stream.on("error", async (error) => {
      console.error(error);
      await cleanup();

      if (!response.headersSent) {
        response.status(500).json({ error: "Failed while streaming the downloaded file." });
      } else {
        response.end();
      }
    });

    response.on("close", cleanup);
    stream.on("close", cleanup);
    stream.pipe(response);
  } catch (error) {
    if (downloadDirectory) {
      await removeDirectory(downloadDirectory).catch(() => {});
    }

    console.error(error);
    response.status(400).json({
      error: error instanceof Error ? error.message : "Download failed.",
    });
  }
});

if (existsSync(clientDist)) {
  app.use(express.static(clientDist));

  app.use((_request, response) => {
    response.sendFile(path.join(clientDist, "index.html"));
  });
}

app.listen(port, async () => {
  await fs.mkdir(tempRoot, { recursive: true });
  console.log(`Server listening on http://localhost:${port}`);
});
