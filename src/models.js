// ALL calls to AI models are in this one file, so the model can be swapped by changing
// only this file (or the .env settings). Everything runs locally with Ollama: cost $0.
//   embed(text)   -> a "meaning fingerprint": a list of numbers (768 for nomic-embed-text)
//   chat(prompt)  -> the AI's written answer (used later for answers and extraction)
const config = require('./config');

// nomic-embed-text works best when told what the text is: a page piece or a question.
const EMBED_PREFIX = { document: 'search_document: ', query: 'search_query: ' };

async function callOllama(path, body) {
  const res = await fetch(`${config.ollamaUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(config.modelTimeoutMs), // give up if the model is stuck
  });
  if (!res.ok) throw new Error(`Ollama ${path} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

// kind = 'document' for a page piece, 'query' for a user's question.
async function embed(text, kind = 'document') {
  const data = await callOllama('/api/embed', {
    model: config.embedModel,
    input: EMBED_PREFIX[kind] + text,
    keep_alive: '30m',
  });
  const vector = data.embeddings && data.embeddings[0];
  if (!Array.isArray(vector) || vector.length !== config.embedDimensions) {
    throw new Error(`Expected ${config.embedDimensions} numbers from ${config.embedModel}, got ${vector && vector.length}`);
  }
  return vector;
}

// json = true asks Ollama for JSON output only (used for structured extraction).
async function chat(prompt, { json = false, system } = {}) {
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: prompt });
  const data = await callOllama('/api/chat', {
    model: config.chatModel,
    messages,
    stream: false,
    format: json ? 'json' : undefined,
    keep_alive: '30m', // keep the model in memory between questions (loading it takes ~1 minute)
    options: {
      temperature: 0, // 0 = always the most likely answer, no creativity
      num_ctx: 8192, // how much text the model can read at once; Ollama's default is smaller and silently cuts long prompts
    },
  });
  return data.message.content;
}

module.exports = { embed, chat };
