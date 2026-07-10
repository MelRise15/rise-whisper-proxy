# RISE Whisper Proxy

A tiny Vercel serverless function that forwards audio transcription requests
to OpenAI's Whisper API. It exists because the RISE hiring evaluator
artifact runs inside a sandboxed browser environment that blocks direct
calls to `api.openai.com`. This proxy is a real server, so it has no such
restriction.

## Deploy (2 minutes, no local setup required)

1. Go to https://vercel.com and sign in (a free account is fine).
2. Click **Add New → Project**.
3. Choose **"Deploy without a Git repository"** (or drag-and-drop this
   folder onto the New Project page) and upload this whole `whisper-proxy`
   folder.
4. Click **Deploy**. Vercel will detect `api/transcribe.js` automatically —
   no configuration needed.
5. Once deployed, your endpoint will be at:
   `https://<your-project-name>.vercel.app/api/transcribe`

## Set your OpenAI key (recommended)

Instead of typing your OpenAI key into the browser app every time, store it
once on the server:

1. In the Vercel dashboard, open your project → **Settings → Environment
   Variables**.
2. Add a variable named `OPENAI_API_KEY` with your key as the value.
3. Redeploy (Vercel → Deployments → ⋯ → Redeploy) so the function picks it
   up.

With this set, you can leave the OpenAI key field blank in the RISE
evaluator app — just paste the proxy URL in, and it handles the rest.

If you'd rather keep the key in the browser instead, skip this step; the
proxy will fall back to whatever key the app sends it.

## Use it in the RISE evaluator

Paste `https://<your-project-name>.vercel.app/api/transcribe` into the
**Whisper Proxy URL** field at the top of the evaluator app. That's it —
audio uploads will now route through your proxy instead of failing on the
direct browser call.

## Notes

- CORS is wide open (`Access-Control-Allow-Origin: *`) so the artifact can
  reach it from any Claude.ai session. If you want to lock it down to a
  specific origin later, edit the `Access-Control-Allow-Origin` header in
  `api/transcribe.js`.
- The client sends the raw audio file as the request body (not as a
  multipart FormData upload) — the sandboxed artifact environment can't send
  FormData through fetch. This function reconstructs the multipart upload
  server-side before calling OpenAI.
- **Size limit**: Vercel's free (Hobby) tier caps serverless function
  request bodies around **4.5MB**. Interview recordings larger than that
  will fail here even though the app itself supports files up to Whisper's
  25MB limit. Options if you hit this: trim/compress the audio before
  uploading, upgrade to a Vercel plan with a higher limit, or use Text
  Transcript mode instead for longer interviews.
