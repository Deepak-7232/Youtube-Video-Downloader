# YouTube Downloader Studio

A full-stack downloader app built with React on the frontend and an Express backend that uses `yt-dlp` tooling to inspect a YouTube link, show available video qualities plus audio-only options, and download the selected format.

## Stack

- React + Vite
- Express
- `yt-dlp-exec`
- `ffmpeg-static`

## Before you run it

1. Install Node.js 22 or newer.
2. From the project root, install dependencies:

```bash
cmd /c npm install
```

`yt-dlp-exec` downloads the `yt-dlp` binary during install, so the first install requires internet access.

## Start the app

Run both frontend and backend together:

```bash
cmd /c npm run dev
```

Then open:

- Frontend: `http://localhost:5173`
- Backend API: `http://localhost:5000`

## Production-style run

Build the frontend:

```bash
cmd /c npm run build
```

Start the backend:

```bash
cmd /c npm run start
```

When `client/dist` exists, the backend serves the built frontend automatically.

## Notes

- Use this only for videos you own or have permission to download.
- Some formats are video-only streams. The backend automatically merges those with the best available audio when possible.
- Audio downloads support both `MP3` conversion and an `M4A` audio-only option.
- If downloading high-quality formats fails, reinstall dependencies so the local `yt-dlp` and `ffmpeg` helpers are available.

## Deployment

- Netlify can host the React frontend, but it does not run this Express server by default.
- If you deploy only the frontend to Netlify, requests to `/api/video-info` and `/api/download` will return HTML instead of JSON, which causes errors like `Unexpected token '<'`.
- Deploy the backend separately on a Node-friendly host such as Render, Railway, Fly.io, or a VPS.
- Then set `VITE_API_BASE_URL` in Netlify to your backend URL, for example:

```bash
VITE_API_BASE_URL=https://your-backend-domain.com
```
