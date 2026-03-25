import { useState } from "react";

const apiBase = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");

function classNames(...values) {
  return values.filter(Boolean).join(" ");
}

async function readApiResponse(response) {
  const contentType = response.headers.get("content-type") || "";

  if (contentType.includes("application/json")) {
    return response.json();
  }

  const responseText = await response.text();

  if (responseText.includes("<!DOCTYPE html") || responseText.includes("<html")) {
    throw new Error(
      "The frontend reached an HTML page instead of the API. Deploy the backend separately and set VITE_API_BASE_URL to that backend URL.",
    );
  }

  throw new Error(responseText || "The API returned an unexpected response.");
}

function getDownloadUrl(url, optionId) {
  const params = new URLSearchParams({
    url,
    optionId,
  });

  return `${apiBase}/api/download?${params.toString()}`;
}

export default function App() {
  const [url, setUrl] = useState("");
  const [video, setVideo] = useState(null);
  const [selectedOptionId, setSelectedOptionId] = useState("");
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState("");
  const [downloadState, setDownloadState] = useState("idle");

  const allOptions = video ? [...(video.formats || []), ...(video.audioOptions || [])] : [];
  const selectedOption = allOptions.find((option) => option.id === selectedOptionId) || null;

  async function handleAnalyze(event) {
    event.preventDefault();

    if (!url.trim()) {
      setError("Paste a YouTube link first.");
      return;
    }

    setStatus("loading");
    setError("");
    setDownloadState("idle");

    try {
      const response = await fetch(`${apiBase}/api/video-info`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url: url.trim() }),
      });

      const payload = await readApiResponse(response);

      if (!response.ok) {
        throw new Error(payload.error || "Failed to analyze the video.");
      }

      setVideo(payload.video);
      setSelectedOptionId(payload.video.formats[0]?.id || payload.video.audioOptions?.[0]?.id || "");
      setStatus("ready");
    } catch (requestError) {
      setVideo(null);
      setSelectedOptionId("");
      setStatus("error");
      setError(requestError instanceof Error ? requestError.message : "Failed to analyze the video.");
    }
  }

  function handleDownload() {
    if (!video || !selectedOptionId) {
      setError("Choose a download option before downloading.");
      return;
    }

    setError("");
    setDownloadState("pending");
    window.location.href = getDownloadUrl(video.url, selectedOptionId);
    window.setTimeout(() => {
      setDownloadState("idle");
    }, 2000);
  }

  return (
    <main className="page-shell">
      <section className="hero-panel">
        <div className="hero-copy">
          <h1>Pick the exact quality you want before the download starts.</h1>
          <p className="hero-text">
            Paste a YouTube link, inspect the available formats, then download the version that fits your
            device, bandwidth, or archive needs.
          </p>

          <form className="link-form" onSubmit={handleAnalyze}>
            <label className="input-label" htmlFor="video-url">
              YouTube video link
            </label>
            <div className="input-row">
              <input
                id="video-url"
                name="video-url"
                type="url"
                placeholder="https://www.youtube.com/watch?v=..."
                value={url}
                onChange={(event) => setUrl(event.target.value)}
              />
              <button type="submit" className="primary-button" disabled={status === "loading"}>
                {status === "loading" ? "Scanning..." : "Show qualities"}
              </button>
            </div>
          </form>

          <div className="hero-points">
            <div>
              <span>Adaptive quality cards</span>
              <p>Each format shows resolution, container, estimated size, and whether audio is included.</p>
            </div>
            <div>
              <span>Single-click download</span>
              <p>Video-only streams are merged with the best available audio automatically when possible.</p>
            </div>
          </div>

          {(error || status === "error") && <div className="error-banner">{error || "Something went wrong."}</div>}
        </div>

        <div className="hero-preview">
          {video ? (
            <article className="video-card">
              <div className="video-thumb-wrap">
                {video.thumbnail ? (
                  <img className="video-thumb" src={video.thumbnail} alt={video.title} />
                ) : (
                  <div className="video-thumb placeholder">Preview unavailable</div>
                )}
                <div className="video-meta-strip">
                  <span>{video.durationLabel}</span>
                  <span>{video.viewCountLabel} views</span>
                </div>
              </div>

              <div className="video-card-body">
                <p className="channel-name">{video.channel}</p>
                <h2>{video.title}</h2>
                <p className="format-count">{allOptions.length} download options found</p>
              </div>
            </article>
          ) : (
            <article className="empty-preview">
              <p className="empty-kicker">Ready for input</p>
              <h2>Your selected video appears here.</h2>
              <p>
                After analysis, you will get a clean quality selector with file details and a direct download
                action.
              </p>
            </article>
          )}
        </div>
      </section>

      <section className="formats-panel">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Available formats</p>
            <h3>Select a version</h3>
            <p className="section-subtitle">Video qualities and audio-only downloads are listed separately.</p>
          </div>
          <button
            type="button"
            className="download-button"
            onClick={handleDownload}
            disabled={!video || !selectedOptionId || downloadState === "pending"}
          >
            {downloadState === "pending"
              ? "Preparing..."
              : selectedOption?.category === "audio"
                ? `Download ${selectedOption.quality}`
                : "Download selected"}
          </button>
        </div>

        {video?.formats?.length ? (
          <div className="options-group">
            <div className="group-heading">
              <p className="group-title">Video</p>
              <span className="group-meta">Choose the exact playback quality you want</span>
            </div>
            <div className="formats-grid">
              {video.formats.map((format) => {
                const selected = selectedOptionId === format.id;

                return (
                  <button
                    type="button"
                    key={format.id}
                    className={classNames("format-card", selected && "selected")}
                    onClick={() => setSelectedOptionId(format.id)}
                  >
                    <div className="format-topline">
                      <span className="quality-pill">{format.quality}</span>
                      <span className="container-pill">{format.ext.toUpperCase()}</span>
                    </div>

                    <h4>{format.resolution}</h4>
                    <p>{format.note}</p>

                    <div className="format-stats">
                      <span>{format.fps ? `${format.fps} fps` : "Standard fps"}</span>
                      <span>{format.sizeLabel}</span>
                    </div>

                    <div className="format-foot">
                      <span>{format.hasAudio ? "Audio included" : "Audio will be merged"}</span>
                      <span>{format.dynamicRange || "SDR"}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {video?.audioOptions?.length ? (
          <div className="options-group">
            <div className="group-heading">
              <p className="group-title">Audio</p>
              <span className="group-meta">Download music, podcasts, or spoken content without the video track</span>
            </div>
            <div className="formats-grid audio-grid">
              {video.audioOptions.map((format) => {
                const selected = selectedOptionId === format.id;

                return (
                  <button
                    type="button"
                    key={format.id}
                    className={classNames("format-card", "audio-card", selected && "selected")}
                    onClick={() => setSelectedOptionId(format.id)}
                  >
                    <div className="format-topline">
                      <span className="quality-pill audio-pill">{format.quality}</span>
                      <span className="container-pill">{format.ext.toUpperCase()}</span>
                    </div>

                    <h4>{format.resolution}</h4>
                    <p>{format.note}</p>

                    <div className="format-stats">
                      <span>Best available audio</span>
                      <span>{format.sizeLabel}</span>
                    </div>

                    <div className="format-foot">
                      <span>Audio only</span>
                      <span>{format.quality === "MP3" ? "Portable" : "Higher fidelity"}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {!video && (
          <div className="formats-empty">
            <p>No formats loaded yet.</p>
            <span>Analyze a YouTube link to populate this area.</span>
          </div>
        )}
      </section>
    </main>
  );
}
