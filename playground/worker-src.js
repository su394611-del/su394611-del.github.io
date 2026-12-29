// The OncoTrace engine adds MedSparse v2 (sliding-window attention with sinks, shared expert); the other models keep engine-src.js.
importScripts('/oncotrace/playground/engine.js?v=20261229-trace');
const E2 = self.PlaygroundEngine;
importScripts('engine-src.js?v=20261229-trace');
try { importScripts('gpu-engine.js?v=20261229-gpu1'); } catch (e) { /* the processor engine still works */ }

/* Playground worker: downloads models from Hugging Face, caches them, and generates text. */
const E = self.PlaygroundEngine;
const CACHE_NAME = 'ss-model-playground-v1';
const SFT_SYSTEM = 'Provide accurate educational medical information, and acknowledge uncertainty.';
const models = new Map();
let stopFlag = false;
const post = (m) => self.postMessage(m);
const tick = () => new Promise((r) => setTimeout(r, 0));
const decodeText = (buf) => new TextDecoder().decode(buf);

async function resolveRevision(repo) {
  // Pin to the current commit so a new release on the Hub invalidates the browser cache.
  try {
    const r = await fetch(`https://huggingface.co/api/models/${repo}`);
    if (r.ok) { const j = await r.json(); if (j.sha) return j.sha; }
  } catch (e) { /* offline or blocked: fall back to main */ }
  return 'main';
}

/** Set up the graphics card for a model. Returns null unless it reproduces the processor's results on a short test. */
async function setUpGpu(key, model, tok) {
  if (!self.PlaygroundGPU || !self.navigator.gpu) return null;
  let gpu = null;
  try {
    gpu = await PlaygroundGPU.GPUMixtral.create(model);
    const ids = tok.encode('Randomized controlled trials compare outcomes between patient groups over time.').slice(0, 11);
    const test = await PlaygroundGPU.compare(model, gpu, ids);
    if (!test.match) throw new Error(`Graphics card results differ by ${test.worst}`);
    gpu.onlost = () => {
      const entry = models.get(key);
      if (entry && entry.gpu === gpu) { entry.gpu = null; entry.perf = null; post({ type: 'gpu-lost', key }); }
    };
    return { gpu, perf: { gpu: 1000 / test.gpuMs, cpu: 1000 / test.cpuMs } };
  } catch (error) {
    console.info('Playground: using the processor. ' + ((error && error.message) || error));
    if (gpu) gpu.dispose();
    return null;
  }
}
function unload(key) {
  const entry = models.get(key);
  models.delete(key);
  if (entry && entry.gpu) entry.gpu.dispose();
  post({ type: 'unloaded', key });
}

async function fetchCached(url, onProgress, cacheable) {
  let cache = null;
  if (cacheable) {
    try {
      cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) { const b = await hit.arrayBuffer(); if (onProgress) onProgress(b.byteLength, b.byteLength, true); return b; }
    } catch (e) { cache = null; }
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status}) for ${url.split('/').pop()}`);
  const total = Number(res.headers.get('content-length')) || 0;
  let buf;
  if (res.body && onProgress) {
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0, last = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      if (got - last > 2 * 1024 * 1024) { last = got; onProgress(got, total || got, false); }
    }
    const out = new Uint8Array(got);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    buf = out.buffer;
  } else {
    buf = await res.arrayBuffer();
  }
  if (onProgress) onProgress(buf.byteLength, buf.byteLength, false);
  if (cache) { try { await cache.put(url, new Response(buf)); } catch (e) { /* quota: just don't cache */ } }
  return buf;
}

async function dropOldRevisions(repo, base) {
  // Weights are cached per Hub commit. Remove older commits of this model, or every release would leave ~160 MB behind.
  try {
    const cache = await caches.open(CACHE_NAME);
    for (const req of await cache.keys()) {
      if (req.url.startsWith(`https://huggingface.co/${repo}/resolve/`) && !req.url.startsWith(base)) await cache.delete(req);
    }
  } catch (e) { /* cleaning up is optional */ }
}

let wanted = null;  // the large model asked for most recently
async function load({ key, repo, kind }) {
  if (models.has(key)) { const m = models.get(key); post({ type: 'ready', key, ctx: m.model.maxLen, cached: true, perf: m.perf }); return; }
  if (kind !== 'gpt2') {
    // Keep at most one 155-162 MB MedSparse model in memory.
    wanted = key;
    for (const [k, m] of models) if (m.kind !== 'gpt2') unload(k);
  }
  const rev = await resolveRevision(repo);
  const cacheable = rev !== 'main';
  const base = `https://huggingface.co/${repo}/resolve/${rev}/`;
  const [cfgBuf, tokBuf] = await Promise.all([
    fetchCached(base + 'config.json', null, cacheable),
    fetchCached(base + 'tokenizer.json', null, cacheable),
  ]);
  const cfg = JSON.parse(decodeText(cfgBuf));
  const tok = new E.ByteLevelBPE(JSON.parse(decodeText(tokBuf)));
  let fromCache = false;
  const weights = await fetchCached(base + 'model.safetensors', (got, total, cached) => {
    fromCache = fromCache || cached;
    post({ type: 'progress', key, got, total, cached });
  }, cacheable);
  post({ type: 'progress', key, got: weights.byteLength, total: weights.byteLength, cached: fromCache, preparing: true });
  const tensors = E.parseSafetensors(weights);
  const model = kind === 'medsparse-v2' ? new E2.MixtralModel(cfg, tensors)
    : kind === 'mixtral' ? new E.MixtralModel(cfg, tensors) : new E.GPT2Model(cfg, tensors);
  if (tok.size !== model.V) throw new Error(`Tokenizer has ${tok.size} tokens but the model expects ${model.V}`);
  if (cacheable) await dropOldRevisions(repo, base);
  // Another large model was requested while this one was downloading: leave this one in the browser cache only.
  if (kind !== 'gpt2' && wanted !== key) { post({ type: 'unloaded', key }); return; }
  let fast = null;
  if (kind !== 'gpt2') {   // Tiny GPT is already quick on the processor
    if (self.navigator.gpu) post({ type: 'progress', key, got: 1, total: 1, checking: true });
    fast = await setUpGpu(key, model, tok);
    if (wanted !== key) { if (fast) fast.gpu.dispose(); post({ type: 'unloaded', key }); return; }
  }
  const perf = fast && !fast.gpu.lost ? fast.perf : null;
  models.set(key, { kind, model, tok, cfg, rev, gpu: perf ? fast.gpu : null, perf });
  post({ type: 'ready', key, ctx: model.maxLen, cached: fromCache, rev, perf });
}

function penalize(logits, generated, penalty) {
  if (!(penalty > 1) || !generated.length) return logits;
  const l = Float32Array.from(logits);
  for (const g of new Set(generated)) l[g] = l[g] > 0 ? l[g] / penalty : l[g] * penalty;
  return l;
}

/** What the model considered for one token: its five likeliest options and the chosen token's own probability. */
function inspect(logits, chosen, tok, routes, experts) {
  let max = -Infinity;
  for (let i = 0; i < logits.length; i++) if (logits[i] > max) max = logits[i];
  let sum = 0;
  const best = [];
  for (let i = 0; i < logits.length; i++) {
    const v = Math.exp(logits[i] - max);
    sum += v;
    if (best.length < 5 || v > best[4][1]) {
      best.push([i, v]);
      best.sort((a, b) => b[1] - a[1]);
      if (best.length > 5) best.pop();
    }
  }
  return {
    text: tok.decode([chosen], false), p: Math.exp(logits[chosen] - max) / sum,
    top: best.map(([id, v]) => ({ text: tok.decode([id], false), p: v / sum, chosen: id === chosen })),
    routes: routes && routes.length ? routes.map((layer) => layer.slice()) : null,
    experts,
  };
}

async function generate(msg) {
  const entry = models.get(msg.key);
  if (!entry) { post({ type: 'error', reqId: msg.reqId, message: 'Load the model first.' }); return; }
  stopFlag = false;
  const { tok, kind } = entry;
  const onGpu = msg.device === 'gpu' && !!entry.gpu;
  const model = onGpu ? entry.gpu : entry.model;
  let text = String(msg.text || '').replace(/\t/g, ' ');
  if (msg.mode === 'sft') text = `### System:\n${SFT_SYSTEM}\n\n### User:\n${text}\n\n### Assistant:\n`;
  const bos = kind !== 'gpt2' ? tok.tokenToId('<bos>') : null;  // same as the published load_model.py
  let ids = (bos != null ? [bos] : []).concat(tok.encode(text));
  if (!ids.length) { post({ type: 'error', reqId: msg.reqId, message: 'Type something first.' }); return; }
  const maxNew = Math.max(1, Math.min(msg.maxNew | 0, model.maxLen - 1));
  let truncated = false;
  if (ids.length + maxNew > model.maxLen) { ids = ids.slice(ids.length - (model.maxLen - maxNew)); truncated = true; }
  const eos = tok.tokenToId('<eos>');
  model.reset();
  model.trace = [];
  post({ type: 'start', reqId: msg.reqId, promptTokens: ids.length, truncated });
  let logits = null;
  for (let i = 0; i < ids.length; i++) {
    logits = await model.step(ids[i], i === ids.length - 1);
    if (i % 8 === 7) { await tick(); if (stopFlag) { post({ type: 'done', reqId: msg.reqId, tokens: 0, ms: 0, stopped: true }); return; } }
  }
  const gen = [];
  const t0 = performance.now();
  for (let i = 0; i < maxNew; i++) {
    if (stopFlag) break;
    const scored = penalize(logits, gen, msg.penalty);
    const next = E.sample(scored, msg.temperature, msg.topK);
    if (next === eos) break;
    const info = inspect(scored, next, tok, model.trace, model.E);
    gen.push(next);
    post({ type: 'token', reqId: msg.reqId, text: tok.decode(gen), info });
    if (i === maxNew - 1 || model.pos >= model.maxLen) break;
    logits = await model.step(next, true);
    if (!onGpu) await tick();   // reading back from the graphics card already lets a Stop message through
  }
  post({ type: 'done', reqId: msg.reqId, tokens: gen.length, ms: performance.now() - t0, stopped: stopFlag });
}

self.onmessage = (event) => {
  const msg = event.data || {};
  if (msg.type === 'stop') { stopFlag = true; return; }
  if (msg.type === 'load') load(msg).catch((err) => post({ type: 'error', key: msg.key, message: String((err && err.message) || err) }));
  if (msg.type === 'generate') generate(msg).catch((err) => post({ type: 'error', reqId: msg.reqId, message: String((err && err.message) || err) }));
};
