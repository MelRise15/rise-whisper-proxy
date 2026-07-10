// Vercel Serverless Function: proxies audio transcription requests to
// OpenAI's Whisper API for the RISE hiring evaluator artifact.
//
// This version accepts a REAL multipart/form-data submission (from a native
// HTML <form> + hidden <iframe>, not a JS fetch() call) because fetch() in
// the artifact's sandboxed environment has proven unreliable for this kind
// of upload. Form submissions are a completely different, much older
// browser mechanism and aren't subject to whatever is breaking fetch here.
//
// Because the client can't read a cross-origin iframe's response body
// directly, this function replies with a tiny HTML page that posts the
// transcription result back to the parent window via postMessage — a
// mechanism explicitly designed to work across origins.

import busboy from 'busboy';

export const config = {
  api: {
    bodyParser: false,
  },
};

function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    const bb = busboy({ headers: req.headers });
    const chunks = [];
    let filename = 'audio.mp3';
    let mimeType = 'application/octet-stream';
    let reqId = '';
    let formApiKey = '';

    bb.on('file', (_name, stream, info) => {
      filename = info.filename || filename;
      mimeType = info.mimeType || mimeType;
      stream.on('data', (d) => chunks.push(d));
    });
    bb.on('field', (name, value) => {
      if (name === 'reqId') reqId = value;
      if (name === 'apiKey') formApiKey = value;
    });
    bb.on('close', () => resolve({ buffer: Buffer.concat(chunks), filename, mimeType, reqId, formApiKey }));
    bb.on('error', reject);
    req.pipe(bb);
  });
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function htmlResponse(res, payload) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.status(200).send(
    '<!doctype html><html><body><script>' +
      'window.parent.postMessage(' + JSON.stringify(payload) + ', "*");' +
      '</script></body></html>'
  );
}

export default async function handler(req, res) {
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

  const url = new URL(req.url, 'https://' + req.headers.host);
  const useIframeMode = url.searchParams.get('mode') === 'iframe';

  try {
    const contentType = req.headers['content-type'] || '';
    let buffer, filename, mimeType, reqId = '', formApiKey = '';

    if (contentType.startsWith('multipart/form-data')) {
      const parsed = await parseMultipart(req);
      buffer = parsed.buffer;
      filename = parsed.filename;
      mimeType = parsed.mimeType;
      reqId = parsed.reqId;
      formApiKey = parsed.formApiKey;
    } else {
      // Backward-compatible path: raw file body with X-Filename header,
      // used by the original fetch()-based client.
      buffer = await readRawBody(req);
      mimeType = contentType || 'application/octet-stream';
      const filenameHeader = req.headers['x-filename'];
      filename = filenameHeader ? decodeURIComponent(filenameHeader) : 'audio.mp3';
    }

    if (!buffer || !buffer.length) {
      const errPayload = { type: 'whisper-result', reqId, error: 'No audio data received.' };
      if (useIframeMode) return htmlResponse(res, errPayload);
      res.status(400).json({ error: 'No audio data received in the request body.' });
      return;
    }

    const forwardedAuth = req.headers['authorization'] || '';
    const headerKey = forwardedAuth.startsWith('Bearer ') ? forwardedAuth.slice(7) : '';
    const apiKey = process.env.OPENAI_API_KEY || formApiKey || headerKey;

    if (!apiKey) {
      const errPayload = { type: 'whisper-result', reqId, error: 'No OpenAI API key available. Set OPENAI_API_KEY in Vercel, or send one from the client.' };
      if (useIframeMode) return htmlResponse(res, errPayload);
      res.status(400).json(errPayload);
      return;
    }

    const form = new FormData();
    const blob = new Blob([buffer], { type: mimeType });
    form.append('file', blob, filename);
    form.append('model', 'whisper-1');

    const openaiRes = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });

    const rawText = await openaiRes.text();

    if (!openaiRes.ok) {
      const errPayload = { type: 'whisper-result', reqId, error: 'OpenAI error (' + openaiRes.status + '): ' + rawText.slice(0, 300) };
      if (useIframeMode) return htmlResponse(res, errPayload);
      res.status(openaiRes.status);
      res.setHeader('Content-Type', 'application/json');
      res.send(rawText);
      return;
    }

    let text = '';
    try {
      const parsed = JSON.parse(rawText);
      text = parsed.text || '';
    } catch {
      text = rawText;
    }

    if (useIframeMode) {
      return htmlResponse(res, { type: 'whisper-result', reqId, text });
    }
    res.status(200);
    res.setHeader('Content-Type', 'application/json');
    res.send(rawText);
  } catch (err) {
    const errPayload = { type: 'whisper-result', error: 'Proxy error: ' + err.message };
    if (useIframeMode) return htmlResponse(res, errPayload);
    res.status(500).json({ error: 'Proxy error', message: err.message });
  }
}