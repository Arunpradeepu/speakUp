const ALLOWED_PATHS = new Set(['/chat/completions', '/audio/transcriptions']);

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const key = process.env.GROQ_API_KEY;
  if (!key) {
    return res.status(500).json({ error: 'Server GROQ_API_KEY is not configured' });
  }

  const targetPath = String(req.query.path || '');
  if (!ALLOWED_PATHS.has(targetPath)) {
    return res.status(403).json({ error: 'Endpoint not allowed on free trial' });
  }

  try {
    const rawBody = await readRawBody(req);
    const headers = { Authorization: `Bearer ${key}` };
    if (req.headers['content-type']) {
      headers['Content-Type'] = req.headers['content-type'];
    }

    const upstream = await fetch(`https://api.groq.com/openai/v1${targetPath}`, {
      method: 'POST',
      headers,
      body: rawBody,
    });

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.status(upstream.status);
    const ct = upstream.headers.get('content-type');
    if (ct) res.setHeader('Content-Type', ct);
    return res.send(buf);
  } catch (err) {
    return res.status(502).json({ error: err.message || 'Upstream Groq error' });
  }
}

module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
