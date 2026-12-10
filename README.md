# FrameDrop

FrameDrop is a static video-download interface backed by a small FastAPI service. The frontend and backend deploy independently. Use it only for media you own or are authorized to download, and follow the source site's terms. The service supports optional cookies for your own private or unlisted videos, but does not provide DRM downloads or unauthorized access.

## Project layout

```text
frontend/  Static HTML, CSS, and JavaScript for Netlify
backend/   FastAPI, yt-dlp, and FFmpeg Docker service
```

## Run locally

1. Install Python 3.11+ and FFmpeg.
2. In `backend/`, create a virtual environment and install requirements:

   ```sh
   python -m venv .venv
   . .venv/bin/activate
   pip install -r requirements.txt
   uvicorn main:app --reload --port 8000
   ```

   On Windows PowerShell, activate with `.venv\Scripts\Activate.ps1`.
3. Open `frontend/index.html` through a local static server. For example, run `python -m http.server 5500` from `frontend/`.
4. Open `http://localhost:5500`. The default frontend API address is `http://localhost:8000`.

## Deploy the backend

Build and run the container locally to smoke-test it:

```sh
docker build -f backend/Dockerfile -t framedrop-api .
docker run --rm -p 8000:8000 -e FRONTEND_ORIGINS=http://localhost:5500 framedrop-api
```

The service listens on `0.0.0.0` and uses the platform-provided `PORT` (default `8000`). `/health` is the health-check endpoint. Set `FRONTEND_ORIGINS` to a comma-separated list of exact frontend origins, including the scheme and deployed hostname, for example `https://your-site.netlify.app`. Do not include a path or trailing slash.

### Render

1. Push this project to a Git provider.
2. In Render, create a **Web Service** from the repository and choose **Docker** as the runtime.
3. Set the Dockerfile path to `backend/Dockerfile` and the Docker build context to the repository root.
4. Add `FRONTEND_ORIGINS` with the Netlify site origin. Render supplies `PORT` automatically.
5. Deploy and wait for `https://<service>.onrender.com/health` to return `{"status":"ok"}`.

### Koyeb

1. Create an App from the Git repository and select the Dockerfile deployment method.
2. Set the Dockerfile path to `backend/Dockerfile` and choose the repository root as the build context.
3. Expose the HTTP service on port `8000` (or use Koyeb's assigned `PORT`) and set `FRONTEND_ORIGINS` to your Netlify origin.
4. Deploy and check the service's `/health` route.

### Optional cookies for private or unlisted videos

To authorize downloads from your own accounts, provide a Netscape-format `cookies.txt` through one of these platform-specific options:

- **Render:** Upload `cookies.txt` as a **Secret File** with the exact mount path `/etc/secrets/cookies.txt`. Render mounts secret files read-only, so the backend copies the file to `/tmp` for each request.
- **Koyeb:** Set `COOKIES_BASE64` to the Base64-encoded contents of `cookies.txt`. For example, on Linux/macOS run `base64 -w0 cookies.txt`; in PowerShell run `[Convert]::ToBase64String([IO.File]::ReadAllBytes("cookies.txt"))`.

Keep `cookies.txt` private. It is excluded by `.gitignore` and `.dockerignore`; never put it in a public repository or container build context. If neither option is configured, public downloads work normally without `cookiefile`.

## Deploy the frontend to Netlify

1. Update `API_BASE_URL` at the top of `frontend/app.js` to the deployed backend origin, such as `https://your-service.onrender.com` (no trailing slash).
2. In Netlify, import the repository and set the publish directory to `frontend`. No build command is required. The included `frontend/netlify.toml` also configures static publishing and basic response headers.
3. After the site is deployed, set the backend's `FRONTEND_ORIGINS` value to the exact Netlify origin, then redeploy/restart the backend.

For drag-and-drop deploys, upload the contents of `frontend/`. Remember to update `API_BASE_URL` first; the backend must still be deployed separately.

## API

- `GET /health` returns `{"status":"ok"}`.
- `POST /api/download` accepts JSON with `url`, `quality`, `fps`, and `audio_bitrate`. Video is returned as MP4; audio-only is returned as MP3.

Example request:

```json
{
  "url": "https://example.com/your-authorized-video",
  "quality": "1080",
  "fps": "30",
  "audio_bitrate": "192"
}
```

Quality values are `best`, `2160`, `1440`, `1080`, `720`, `480`, `360`, or `audio`. FPS values are `source`, `60`, `30`, or `24`; bitrate values are `320`, `256`, `192`, `128`, or `96` kbps. Video is stream-copied where possible and audio is encoded to the selected bitrate. Downloads are limited to 1 GB and temporary files are removed after the response completes or fails.

The API accepts public HTTP/HTTPS URLs only and blocks local/private hosts. Cross-origin access is limited to the origins configured in `FRONTEND_ORIGINS`. Downloads may fail when the source blocks automated access, requires authentication, or does not provide compatible streams.