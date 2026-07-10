// Vercel Serverless Function: proxies audio transcription requests to
// OpenAI's Whisper API, so the RISE hiring evaluator artifact (which runs in
// a sandbox that can neither call api.openai.com directly nor send
// FormData/multipart bodies through fetch) can still reach Whisper.
//
// The client sends the raw audio file as the request body (not wrapped in
// FormData) with its original filename in an X-Filename header. This
// function reconstructs the multipart form data OpenAI expects and calls
// Whisper server-side, where there's no sandbox restriction at all.

export const config = {
  api: {
    bodyParser: false, // we need the raw bytes, not JSON/urlencoded parsing
  },
};

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  // Allow the browser-based artifact to call this from any origin.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Filename');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    const bodyBuffer = await readRawBody(req);
    if (!bodyBuffer.length) {
      res.status(400).json({ error: 'No audio data received in the request body.' });
      return;
    }

    const mimeType = req.headers['content-type'] || 'application/octet-stream';
    const filenameHeader = req.headers['x-filename'];
    const filename = filenameHeader ? decodeURIComponent(filenameHeader) : 'audio.mp3';

    // Prefer a key stored server-side in Vercel's env vars, so the real
    // OpenAI key never has to leave your server. Falls back to whatever key
    // the client sent, if you'd rather manage it from the app instead.
    const forwardedAuth = req.headers['authorization'] || '';
    const clientKey = forwardedAuth.startsWith('Bearer ') ? forwardedAuth.slice(7) : '';
    const apiKey = process.env.OPENAI_API_KEY || clientKey;

    if (!apiKey) {
      res.status(400).json({
        error: 'No OpenAI API key available. Set OPENAI_API_KEY in your Vercel project settings, or send one from the client.',
      });
      return;
    }

    // Reconstruct the multipart upload here, server-side — no sandbox to
    // fight with in this environment, so FormData works normally.
    const form = new FormData();
    const blob = new Blob([bodyBuffer], { type: mimeType });
    form.append('file', blob, filename);
    form.append('model', 'whisper-1');

    const openaiRes = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
    });

    const data = await openaiRes.text();
    res.status(openaiRes.status);
    res.setHeader('Content-Type', 'application/json');
    res.send(data);
  } catch (err) {
    res.status(500).json({ error: 'Proxy error', message: err.message });
  }
}
