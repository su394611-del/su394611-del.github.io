/* OncoTrace playground: one model (MedSparse OncoTrace, DPO v2), run entirely in the browser by worker.js. */
(function () {
  'use strict';
  var REPO = 'sudhanshu42844/medsparse-oncotrace-dpo-v2';
  var SIZE = '162 MB';
  var DEFAULTS = { maxNew: 160, temperature: 0, topK: 40, penalty: 1.2 };
  // Real MIRIAD questions from papers held out of every training stage, with the published reference answer.
  var EXAMPLES = [
    {
      "q": "What role do dendritic cells (DCs) play in the immune response to tumors?",
      "ref": "Dendritic cells (DCs) are innate immune cells that have a key role in priming, orientation, and regulation of adaptive immune responses. They act as sentinels in the periphery, capturing microbial antigens and presenting them to naïve T lymphocytes. DCs can become fully mature following stimulation and function as antigen-presenting cells (APCs). However, in an immature state, they function as tolerance-inducing cells, regulating the activation of latent and auto-reactive T cells. Alterations in DCs' stimulatory capacity have been observed in diverse tumor types, and the constitutive activation of STAT3 signaling has been associated with abnormal myeloid cell differentiation, including DCs, contributing to the suppression of tumor-specific immune responses.",
      "tier": "cancer_vaccine"
    },
    {
      "q": "How can radiation therapy act as an in vivo vaccination event and stimulate the immune system?",
      "ref": "Radiation therapy can act as an in vivo vaccination event by causing tumor cell death and releasing antigens in waves with each successive treatment cycle. This release of antigens stimulates the immune system and can lead to an immune response against the tumor. The balance between tumor cell death and radioprotective responses in target tumor cells determines the clinical response to radiation therapy.",
      "tier": "cancer_vaccine"
    },
    {
      "q": "How do anti-PD-1 and anti-CTLA-4 agents work in immunotherapy?",
      "ref": "Anti-PD-1 and anti-CTLA-4 agents target receptors expressed by T cells, B cells, and macrophages, allowing the host immune system to mount a response against cancer cells. They inhibit the negative regulation of immune responses by binding to their ligands, thereby enhancing the immune response against cancer cells.",
      "tier": "cancer_immunology"
    },
    {
      "q": "What is the role of PD-L1 in lung adenocarcinoma with EGFR mutations?",
      "ref": "PD-L1 is a member of the B7 protein family and acts as an inhibitory molecule of T-cell activation. In lung adenocarcinoma with EGFR mutations, tumor cells express high levels of PD-L1 on their surfaces. PD-L1 binds to PD-1 on the surface of T-cells, inhibiting T-cell proliferation and activation. This impaired immune response allows tumor cells to escape immune surveillance, leading to increased tumor growth, invasion, and metastasis.",
      "tier": "cancer_immunology"
    },
    {
      "q": "How does the combination treatment of DAC and Quis affect CD8-positive T cells in the 5T33MM model?",
      "ref": "The combination treatment of DAC and Quis leads to higher numbers of CD8-positive T cells in the 5T33MM model compared to vehicle and Quis-treated mice. These CD8-positive T cells show lower percentages of PD-L1 and TIM3 expression, and a higher proportion of naive and memory T cells. The combination treatment enhances the presence of CD8-positive T cells and modulates their phenotype.",
      "tier": "cancer_immunology"
    }
  ];

  var $ = function (id) { return document.getElementById(id); };
  var embedded = window.self !== window.top;
  if (embedded) document.documentElement.classList.add('is-embedded');
  var settings = Object.assign({}, DEFAULTS);
  var status = 'idle', busy = false, reqId = 0, worker = null, activeExample = null;

  // ---------------------------------------------------------------- worker
  function getWorker() {
    if (worker) return worker;
    var w = new Worker('worker.js');
    worker = w;
    w.onmessage = function (e) { if (worker === w) onMessage(e.data); };
    w.onerror = function (e) { if (worker === w) recover(e.message); };
    return w;
  }
  function send(msg) { try { getWorker().postMessage(msg); } catch (err) { recover(err.message); } }
  function recover(detail) {
    if (worker) worker.terminate();
    worker = null; busy = false; reqId += 1;
    status = 'error';
    setStatus('The model worker stopped. ' + (detail ? detail + ' ' : '') + 'Try loading the model again.', 'err');
    renderLoader(); renderRun();
  }

  function mb(n) { return (n / 1e6).toFixed(0); }
  function onMessage(m) {
    if (m.type === 'progress') {
      status = 'loading';
      $('progress-bar').style.width = Math.round((m.total ? m.got / m.total : 0) * 100) + '%';
      setStatus(m.preparing ? 'Preparing the model…' : m.cached ? 'Loading from your browser cache…' : 'Downloading ' + mb(m.got) + ' of ' + mb(m.total) + ' MB…');
      renderLoader();
    } else if (m.type === 'ready') {
      status = 'ready';
      setStatus('Ready · runs locally in your browser', 'ok');
      renderLoader(); renderRun();
    } else if (m.type === 'start') {
      if (m.reqId === reqId && m.truncated) $('speed').textContent = 'Question shortened to fit the model’s context.';
    } else if (m.type === 'token') {
      if (m.reqId === reqId) renderOutput(m.text);
    } else if (m.type === 'done') {
      if (m.reqId !== reqId) return;
      busy = false;
      var secs = m.ms / 1000;
      var parts = [];
      if (m.tokens) parts.push(m.tokens + ' tokens · ' + (m.tokens / Math.max(secs, 0.001)).toFixed(1) + ' tokens/s');
      if (m.reason === 'length') parts.push('reached the token limit');
      if (m.reason === 'stopped') parts.push('stopped');
      if (!m.tokens && m.reason !== 'stopped') { parts.push('The model ended its answer immediately. Try again with a higher temperature.'); renderOutput(''); }
      $('speed').textContent = parts.join(' · ');
      renderRun();
    } else if (m.type === 'error') {
      if (m.scope === 'load') { status = 'error'; setStatus(m.message, 'err'); renderLoader(); renderRun(); }
      else if (m.reqId === reqId && busy) { busy = false; $('speed').textContent = m.message; renderRun(); }
    }
  }

  // ---------------------------------------------------------------- rendering
  function setStatus(text, cls) { var el = $('load-status'); el.textContent = text || ''; el.className = 'status' + (cls ? ' ' + cls : ''); }
  function renderLoader() {
    $('load-btn').hidden = status === 'ready' || status === 'loading';
    $('load-btn').textContent = status === 'error' ? 'Try again' : 'Load model · ' + SIZE;
    $('progress').hidden = status !== 'loading';
  }
  function renderRun() {
    $('run').disabled = busy || status !== 'ready';
    $('run').textContent = status === 'ready' ? 'Ask' : 'Load the model to ask';
    $('stop').hidden = !busy;
  }
  function renderOutput(text) {
    var out = $('output');
    out.textContent = '';
    if (text === null || text === '') {
      var ph = document.createElement('span'); ph.className = 'placeholder';
      ph.textContent = text === '' ? '(no output)' : 'The answer appears here.';
      out.appendChild(ph); return;
    }
    out.appendChild(document.createTextNode(text.replace(/^\s+/, '')));
  }
  function renderReference() {
    var box = $('reference'), ex = activeExample;
    var matches = ex && $('prompt').value.trim() === ex.q;
    box.hidden = !matches;
    if (matches) $('reference-text').textContent = ex.ref;
  }

  function bindSlider(id, key, fmt) {
    var input = $(id), out = $(id + '-out');
    input.value = String(settings[key]); out.textContent = fmt(settings[key]);
    input.addEventListener('input', function () { settings[key] = Number(input.value); out.textContent = fmt(settings[key]); });
  }

  function load() {
    status = 'loading';
    $('progress-bar').style.width = '0%';
    setStatus('Starting download…');
    renderLoader(); renderRun();
    send({ type: 'load', repo: REPO });
  }
  function run() {
    var text = $('prompt').value.trim();
    if (!text) { text = EXAMPLES[0].q; $('prompt').value = text; activeExample = EXAMPLES[0]; renderReference(); }
    busy = true; reqId += 1;
    renderOutput(''); $('output').textContent = '';
    renderRun();
    $('speed').textContent = 'Reading the question…';
    send({ type: 'generate', reqId: reqId, text: text, maxNew: settings.maxNew, temperature: settings.temperature, topK: settings.topK, penalty: settings.penalty });
  }

  // ---------------------------------------------------------------- setup
  var chips = $('examples');
  EXAMPLES.forEach(function (ex) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.textContent = ex.q;
    b.addEventListener('click', function () { $('prompt').value = ex.q; activeExample = ex; renderReference(); $('prompt').focus(); });
    chips.appendChild(b);
  });
  $('prompt').placeholder = EXAMPLES[0].q;
  $('prompt').addEventListener('input', renderReference);
  $('prompt').addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !$('run').disabled) run(); });
  bindSlider('max-new', 'maxNew', String);
  bindSlider('temperature', 'temperature', function (v) { return v.toFixed(2); });
  bindSlider('top-k', 'topK', String);
  bindSlider('penalty', 'penalty', function (v) { return v.toFixed(2); });
  $('load-btn').addEventListener('click', load);
  $('run').addEventListener('click', run);
  $('stop').addEventListener('click', function () { if (worker) send({ type: 'stop' }); });
  setStatus('Downloads ' + SIZE + ' once from Hugging Face, then runs entirely in your browser.');
  renderLoader(); renderRun(); renderOutput(null);

  // Tell the OncoTrace page how tall this frame's content is, so the iframe fits it.
  if (embedded) {
    var postHeight = function () {
      try { window.parent.postMessage({ type: 'oncotrace-playground:height', height: Math.ceil(document.documentElement.getBoundingClientRect().height) }, location.origin); } catch (e) {}
    };
    if ('ResizeObserver' in window) new ResizeObserver(postHeight).observe(document.body);
    window.addEventListener('load', postHeight);
    postHeight();
  }
})();
