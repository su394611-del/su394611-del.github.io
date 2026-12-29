(function () {
  'use strict';
  var MODELS = {
    oncotrace: {
      tab: 'MedSparse OncoTrace', sub: '40.6M params · new', repo: 'sudhanshu42844/medsparse-oncotrace-dpo-v2', kind: 'medsparse-v2', mode: 'sft', size: '162 MB',
      title: 'MedSparse OncoTrace · DPO v2',
      desc: 'MedSparse OncoTrace is a 40.6M-parameter sparse Mixture-of-Experts model trained on PubMed and MIRIAD, then aligned with DPO. On 200 held-out questions, the released model repeated about 14% fewer four-token sequences than the PubMed checkpoint. Token F1 was similar (0.353 versus 0.354). These scores measure text overlap and repetition. Answers can still be wrong.',
      label: 'Question', placeholder: "What role do dendritic cells (DCs) play in the immune response to tumors?",
      examples: ["What role do dendritic cells (DCs) play in the immune response to tumors?", "How can radiation therapy act as an in vivo vaccination event and stimulate the immune system?", "How do anti-PD-1 and anti-CTLA-4 agents work in immunotherapy?", "What is the role of PD-L1 in lung adenocarcinoma with EGFR mutations?", "How does the combination treatment of DAC and Quis affect CD8-positive T cells in the 5T33MM model?"],
      defaults: { maxNew: 160, temperature: 0, topK: 40, penalty: 1.2 }
    },
    miriad: {
      tab: 'MIRIAD SFT', sub: 'MIRIAD 5.8M · 38.8M params', repo: 'sudhanshu42844/medsparse-healthcare-miriad-sft', kind: 'mixtral', mode: 'sft', size: '155 MB',
      title: 'MedSparse Healthcare LLM · MIRIAD SFT',
      desc: 'The medical SFT model after full-parameter fine-tuning on MIRIAD, 5.8M Q&A pairs drawn from medical research papers. It answers on topic and fluently, but in a 15-question held-out test only about 3 answers were correct or mostly correct and 7 were wrong, so check everything. The five example questions are real MIRIAD questions from papers held out of training.',
      label: 'Question', placeholder: 'What are the risk factors associated with coronary heart disease (CHD)?',
      examples: ['What are the risk factors associated with coronary heart disease (CHD)?', 'How does neuropsychiatric SLE present in patients?', 'How does the sympathetic nervous system influence the renal-body fluid system?', 'What are the short-term and long-term outcomes for older patients who experience a hip fracture?', 'What are some oral infections that can be caused by Staphylococcus aureus?'],
      defaults: { maxNew: 120, temperature: 0, topK: 40, penalty: 1.2 }
    },
    sft: {
      tab: 'Medical SFT', sub: 'MedSparse · 38.8M params', repo: 'sudhanshu42844/medsparse-healthcare-medical-sft', kind: 'mixtral', mode: 'sft', size: '155 MB',
      title: 'MedSparse Healthcare LLM · Medical SFT',
      desc: 'A 38.8M-parameter Mixtral-inspired sparse Mixture-of-Experts model (4 experts, top-2 routing), pretrained on biomedical text and then fully fine-tuned on medical Q&A. Ask an educational question.',
      label: 'Question', placeholder: 'What does randomized controlled trial mean?',
      examples: ['What does randomized controlled trial mean?', 'What is the difference between a virus and a bacterium?', 'Why is hand hygiene important in hospitals?'],
      defaults: { maxNew: 120, temperature: 0.7, topK: 40, penalty: 1.2 }
    },
    pretrained: {
      tab: 'Pretrained', sub: 'MedSparse · 38.8M params', repo: 'sudhanshu42844/medsparse-healthcare-pretrained-from-scratch', kind: 'mixtral', mode: 'raw', size: '155 MB',
      title: 'MedSparse Healthcare LLM · Pretrained',
      desc: 'The same architecture after biomedical pretraining only, before medical fine-tuning. It continues text in the style of research papers.',
      label: 'Start of a passage', placeholder: 'Clinical research explores',
      examples: ['Clinical research explores', 'The patients were randomly assigned to', 'Hypertension is associated with'],
      defaults: { maxNew: 80, temperature: 0.7, topK: 40, penalty: 1.2 }
    },
    tiny: {
      tab: 'Tiny GPT', sub: 'GPT-2 style · 1.06M params', repo: 'sudhanshu42844/my-tiny-llm', kind: 'gpt2', mode: 'raw', size: '4 MB',
      title: 'Tiny GPT-Style Language Model',
      desc: 'A 1.06M-parameter GPT-2-style model trained from random weights on a small TinyStories subset. Expect very simple, often broken stories: it shows the full train-to-inference pipeline at a tiny scale.',
      label: 'Start of a story', placeholder: 'Once upon a time',
      examples: ['Once upon a time', 'The little dog', 'Lily wanted to'],
      defaults: { maxNew: 60, temperature: 0.8, topK: 40, penalty: 1.2 }, maxNewLimit: 100
    }
  };
  var ORDER = ['oncotrace', 'miriad', 'sft', 'pretrained', 'tiny'];
  var $ = function (id) { return document.getElementById(id); };
  var state = {};
  ORDER.forEach(function (k) { state[k] = { status: 'idle', prompt: '', settings: Object.assign({}, MODELS[k].defaults), output: null, tokens: [], picked: 0 }; });
  var current = null, busy = false, reqId = 0, embedded = window.self !== window.top;

  // ---------------------------------------------------------------- worker
  var worker = null;
  function getWorker() {
    if (worker) return worker;
    var instance = new Worker('worker-src.js?v=20261229-gpu2');
    worker = instance;
    instance.onmessage = function (e) { if (worker === instance) onWorkerMessage(e); };
    instance.onerror = function (e) { if (worker === instance) recoverWorker(e.message); };
    return instance;
  }

  function recoverWorker(detail) {
    var message = 'The model worker stopped. ' + (detail ? detail + ' ' : '') + 'Try loading the model again.';
    var wasBusy = busy;
    if (worker) worker.terminate();
    worker = null;
    busy = false;
    reqId += 1;
    ORDER.forEach(function (key) {
      var s = state[key];
      if (s.status === 'loading' || (wasBusy && key === current)) {
        s.status = 'error';
        s.message = message;
      } else if (s.status === 'ready') {
        s.status = 'idle';
        s.message = 'Load the model again from your browser cache.';
      }
    });
    renderLoader();
    renderRun();
    if (wasBusy) {
      $('speed').textContent = message;
      renderOutput(state[current].output, false);
    }
  }

  function sendToWorker(message) {
    try { getWorker().postMessage(message); }
    catch (error) { recoverWorker(error.message); }
  }

  function mb(n) { return (n / 1e6).toFixed(0); }

  function onWorkerMessage(e) {
    var m = e.data;
    if (m.type === 'progress') {
      var s = state[m.key];
      s.status = 'loading';
      s.progress = m.total ? m.got / m.total : 0;
      s.message = m.checking ? 'Checking your graphics card…' : m.preparing ? 'Preparing the model…' : m.cached ? 'Loading from your browser cache…' : 'Downloading ' + mb(m.got) + ' of ' + mb(m.total) + ' MB…';
      if (m.key === current) renderLoader();
    } else if (m.type === 'ready') {
      state[m.key].status = 'ready';
      state[m.key].perf = m.perf || null;
      state[m.key].device = m.perf && m.perf.gpu > m.perf.cpu ? 'gpu' : 'cpu';
      state[m.key].message = readyText(state[m.key]);
      if (m.key === current) { renderLoader(); renderRun(); }
    } else if (m.type === 'gpu-lost') {
      state[m.key].perf = null; state[m.key].device = 'cpu';
      state[m.key].message = 'The graphics card stopped responding. The model now runs on your processor.';
      if (m.key === current) renderLoader();
    } else if (m.type === 'unloaded') {
      state[m.key].status = 'idle';
      state[m.key].message = 'Unloaded to save memory · loads again from your browser cache';
      if (m.key === current) { renderLoader(); renderRun(); }
    } else if (m.type === 'start') {
      if (m.reqId !== reqId) return;
      if (m.truncated) $('speed').textContent = 'Prompt shortened to fit the model’s context.';
    } else if (m.type === 'token') {
      if (m.reqId !== reqId) return;
      state[current].output = m.text;
      renderOutput(m.text, true);
      if (m.info) addToken(m.info);
    } else if (m.type === 'done') {
      if (m.reqId !== reqId) return;
      busy = false;
      var secs = m.ms / 1000;
      if (state[current].perf && m.tokens >= 20) state[current].perf[state[current].device] = m.tokens / secs;   // show the real speed
      $('speed').textContent = m.tokens ? m.tokens + ' tokens · ' + (m.tokens / Math.max(secs, 0.001)).toFixed(1) + ' tokens/s' + (state[current].perf ? (state[current].device === 'gpu' ? ' · graphics card' : ' · processor') : '') + (m.stopped ? ' · stopped' : '') : (m.stopped ? 'Stopped' : 'The model ended its answer immediately. Try again or raise the temperature.');
      if (!m.tokens && !m.stopped) renderOutput('', false);
      renderRun();
      renderInspector();
    } else if (m.type === 'error') {
      if (m.key) { state[m.key].status = 'error'; state[m.key].message = m.message; if (m.key === current) renderLoader(); }
      if (m.reqId === reqId && busy) { busy = false; $('speed').textContent = m.message; renderRun(); }
      if (!m.key && !m.reqId) setStatus(current, m.message, 'err');
    }
  }

  // ---------------------------------------------------------------- rendering
  function setStatus(key, text, cls) { if (key !== current) return; var el = $('load-status'); el.textContent = text || ''; el.className = 'status' + (cls ? ' ' + cls : ''); }

  function readyText(s) { return 'Ready · runs in your browser on your ' + (s.device === 'gpu' ? 'graphics card (WebGPU)' : 'processor'); }

  // Offered only when the graphics card passed its test, so visitors can compare both.
  function renderDevice() {
    var s = state[current], show = s.status === 'ready' && s.perf;
    $('device').hidden = !show;
    if (!show) return;
    ['gpu', 'cpu'].forEach(function (d) {
      var b = $('device-' + d);
      b.setAttribute('aria-pressed', String(s.device === d));
      b.disabled = busy;
      b.lastElementChild.textContent = 'about ' + Math.round(s.perf[d]) + ' tokens/s';
    });
  }

  function renderLoader() {
    var s = state[current], m = MODELS[current], btn = $('load-btn');
    btn.hidden = s.status === 'ready' || s.status === 'loading';
    btn.textContent = s.status === 'error' ? 'Try again' : 'Load model · ' + m.size;
    $('progress').hidden = s.status !== 'loading';
    $('progress-bar').style.width = Math.round((s.progress || 0) * 100) + '%';
    setStatus(current, s.message || (s.status === 'idle' ? 'Downloads ' + m.size + ' once, then runs entirely in your browser.' : ''), s.status === 'ready' ? 'ok' : s.status === 'error' ? 'err' : '');
    renderDevice();
  }

  function renderRun() {
    var s = state[current];
    $('run').disabled = busy || s.status !== 'ready';
    $('run').textContent = s.status === 'ready' ? 'Generate' : 'Load the model to generate';
    $('stop').hidden = !busy;
    renderDevice();
    document.querySelectorAll('.tab').forEach(function (t) { t.disabled = busy && t.dataset.key !== current; });
  }

  function renderOutput(text, generating) {
    var out = $('output'), m = MODELS[current];
    out.textContent = '';
    if (text === null || (text === '' && !generating)) {
      var ph = document.createElement('span'); ph.className = 'placeholder';
      ph.textContent = text === '' ? '(no output)' : 'Output appears here.';
      out.appendChild(ph); return;
    }
    if (m.mode === 'raw') {
      var p = document.createElement('span'); p.className = 'prompt'; p.textContent = state[current].lastPrompt || '';
      out.appendChild(p);
    }
    out.appendChild(document.createTextNode(m.mode === 'sft' ? text.replace(/^\s+/, '') : text));
  }

  // ---------------------------------------------------------------- token inspector
  // Shows real values from the run: next-token probabilities and mixture-of-experts routing.
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
  function shown(text) { return text.replace(/\n/g, '↵').replace(/ /g, '·') || '∅'; }
  function pct(p) { return p >= 0.9995 ? '100%' : p < 0.001 ? '<0.1%' : (p * 100).toFixed(1) + '%'; }

  function tokenButton(info, i) {
    var b = el('button', 'tk', shown(info.text));
    b.type = 'button'; b.dataset.i = i; b.tabIndex = -1;
    b.classList.add(info.p >= 0.5 ? 'tk-hi' : info.p >= 0.1 ? 'tk-mid' : 'tk-lo');
    b.setAttribute('aria-label', 'Token ' + (i + 1) + ', “' + info.text.trim() + '”, probability ' + pct(info.p));
    return b;
  }

  function addToken(info) {
    var s = state[current];
    s.tokens.push(info);
    $('inspector').hidden = false;
    $('tokens').appendChild(tokenButton(info, s.tokens.length - 1));
    pick(s.tokens.length - 1);
  }

  function renderInspector() {
    var s = state[current], box = $('tokens');
    $('inspector').hidden = !s.tokens.length;
    $('copy').hidden = busy || !s.output;
    box.textContent = '';
    if (!s.tokens.length) return;
    s.tokens.forEach(function (info, i) { box.appendChild(tokenButton(info, i)); });
    pick(Math.min(busy ? s.tokens.length - 1 : s.picked, s.tokens.length - 1));
  }

  function pick(i, focus) {
    var s = state[current], info = s.tokens[i], box = $('tokens');
    if (!info) return;
    var old = box.querySelector('[aria-pressed="true"]'), now = box.children[i];
    if (old) { old.setAttribute('aria-pressed', 'false'); old.tabIndex = -1; }
    now.setAttribute('aria-pressed', 'true'); now.tabIndex = 0;
    if (focus) now.focus();
    if (!busy) s.picked = i;

    var probs = $('token-probs');
    probs.textContent = '';
    info.top.concat(info.top.some(function (t) { return t.chosen; }) ? [] : [{ text: info.text, p: info.p, chosen: true }]).forEach(function (t) {
      var row = el('li', t.chosen ? 'is-chosen' : ''), bar = el('span', 'pb'), fill = el('i');
      fill.style.width = Math.max(1, t.p * 100) + '%';
      bar.appendChild(fill);
      row.appendChild(el('code', '', shown(t.text)));
      row.appendChild(bar);
      row.appendChild(el('span', 'pv', pct(t.p) + (t.chosen ? ' ✓' : '')));
      probs.appendChild(row);
    });

    var routes = $('token-routes');
    routes.textContent = '';
    $('routes-box').hidden = !info.routes;
    if (!info.routes) { $('routes-box').parentNode.classList.remove('is-dense'); return; }
    $('routes-hint').textContent = 'Each layer sends the token to ' + info.routes[0].length + ' of its ' + info.experts + ' experts. The percentages show how their outputs are mixed.';
    var dense = info.experts > 8, head = el('tr');
    $('routes-box').parentNode.classList.toggle('is-dense', dense);
    head.appendChild(el('th', '', 'Layer'));
    for (var e = 0; e < info.experts; e++) head.appendChild(el('th', '', (dense ? '' : 'E') + (e + 1)));
    routes.appendChild(head);
    info.routes.forEach(function (layer, l) {
      var most = Math.max.apply(null, layer.map(function (r) { return r[1]; }));
      var tr = el('tr'), th = el('th', '', String(l + 1));
      th.scope = 'row'; tr.appendChild(th);
      for (var x = 0; x < info.experts; x++) {
        var hit = layer.find(function (r) { return r[0] === x; });
        var td = el('td', hit ? 'on' : '', hit ? Math.round(hit[1] * 100) + '%' : '–');
        if (hit) { td.style.setProperty('--w', (hit[1] / most).toFixed(2)); td.title = 'Layer ' + (l + 1) + ', expert ' + (x + 1) + ': ' + Math.round(hit[1] * 100) + '%'; }
        tr.appendChild(td);
      }
      routes.appendChild(tr);
    });
  }

  function bindSlider(id, key, fmt) {
    var input = $(id), out = $(id + '-out');
    input.addEventListener('input', function () { state[current].settings[key] = Number(input.value); out.textContent = fmt(Number(input.value)); });
  }
  function renderSettings() {
    var s = state[current].settings, m = MODELS[current];
    $('max-new').max = String(m.maxNewLimit || 200);
    [['max-new', 'maxNew', String], ['temperature', 'temperature', function (v) { return v.toFixed(2); }], ['top-k', 'topK', String], ['penalty', 'penalty', function (v) { return v.toFixed(2); }]].forEach(function (x) {
      $(x[0]).value = String(s[x[1]]); $(x[0] + '-out').textContent = x[2](s[x[1]]);
    });
  }

  var examples = Vue.createApp({
    data: function () { return { prompts: [] }; },
    methods: { choose: function (text) { $('prompt').value = text; $('prompt').focus(); } },
    render: function () {
      return this.prompts.map(text => Vue.h('button', {
        key: text, type: 'button', class: 'chip', onClick: () => this.choose(text)
      }, text));
    }
  }).mount($('examples'));

  function select(key, focus) {
    if (busy) return;
    var switching = current !== null;
    if (current) state[current].prompt = $('prompt').value;
    current = key;
    var m = MODELS[key], s = state[key];
    document.querySelectorAll('.tab').forEach(function (t) {
      var on = t.dataset.key === key;
      t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    });
    $('panel').setAttribute('aria-labelledby', 'tab-' + key);
    $('model-title').textContent = m.title;
    $('model-desc').textContent = m.desc;
    $('model-card').href = 'https://huggingface.co/' + m.repo;
    $('prompt-label').textContent = m.label;
    $('prompt').placeholder = m.placeholder;
    $('prompt').value = s.prompt;
    examples.prompts = m.examples;
    renderSettings(); renderLoader(); renderRun();
    $('speed').textContent = '';
    renderOutput(s.output, false);
    renderInspector();
    // Keep the entry URL and any demo anchor intact until a visitor selects a tab.
    if (!embedded && switching) {
      try {
        var u = new URL(location.href);
        u.searchParams.set('model', key);
        history.replaceState(history.state, '', u);
      } catch (e) {}
    }
    if (m.kind === 'gpt2' && s.status === 'idle') load();  // 4 MB: load straight away
  }

  function load() {
    var s = state[current], m = MODELS[current];
    s.status = 'loading'; s.progress = 0; s.message = 'Starting download…';
    renderLoader(); renderRun();
    sendToWorker({ type: 'load', key: current, repo: m.repo, kind: m.kind });
  }

  function run() {
    var m = MODELS[current], s = state[current];
    var text = $('prompt').value.trim() || m.placeholder;
    if (!$('prompt').value.trim()) $('prompt').value = text;
    busy = true; reqId += 1;
    s.lastPrompt = text; s.output = ''; s.tokens = []; s.picked = 0;
    renderOutput('', true); renderRun(); renderInspector();
    $('speed').textContent = 'Reading the prompt…';
    sendToWorker({ type: 'generate', reqId: reqId, key: current, mode: m.mode, text: text, device: s.device,
      maxNew: s.settings.maxNew, temperature: s.settings.temperature, topK: s.settings.topK, penalty: s.settings.penalty });
  }

  // ---------------------------------------------------------------- setup
  var tabs = $('tabs');
  ORDER.forEach(function (key) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'tab'; b.id = 'tab-' + key; b.dataset.key = key;
    b.setAttribute('role', 'tab'); b.setAttribute('aria-controls', 'panel');
    b.innerHTML = '<span></span><small></small>';
    b.firstChild.textContent = MODELS[key].tab;
    // Each part of the subtitle gets its own span so narrow tabs can stack the parts
    // instead of leaving a dangling " · " at the end of a line.
    MODELS[key].sub.split(' · ').forEach(function (part, i) {
      if (i) { var sep = document.createElement('span'); sep.className = 'sep'; sep.textContent = ' · '; b.lastChild.appendChild(sep); }
      var s = document.createElement('span'); s.textContent = part; b.lastChild.appendChild(s);
    });
    b.addEventListener('click', function () { select(key); });
    tabs.appendChild(b);
  });
  tabs.addEventListener('keydown', function (e) {
    var i = ORDER.indexOf(current);
    if (e.key === 'ArrowRight') { e.preventDefault(); select(ORDER[(i + 1) % ORDER.length], true); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); select(ORDER[(i + ORDER.length - 1) % ORDER.length], true); }
  });
  bindSlider('max-new', 'maxNew', String);
  bindSlider('temperature', 'temperature', function (v) { return v.toFixed(2); });
  bindSlider('top-k', 'topK', String);
  bindSlider('penalty', 'penalty', function (v) { return v.toFixed(2); });
  $('tokens').addEventListener('click', function (e) { var b = e.target.closest('.tk'); if (b && !busy) pick(Number(b.dataset.i)); });
  $('tokens').addEventListener('keydown', function (e) {
    var step = { ArrowRight: 1, ArrowLeft: -1 }[e.key], s = state[current];
    if (!step || busy) return;
    e.preventDefault();
    pick(Math.max(0, Math.min(s.tokens.length - 1, s.picked + step)), true);
  });
  $('copy').addEventListener('click', function () {
    var s = state[current], text = (MODELS[current].mode === 'raw' ? s.lastPrompt : '') + s.output;
    navigator.clipboard.writeText(text.trim()).then(function () { $('copy').textContent = 'Copied'; }, function () { $('copy').textContent = 'Copy failed'; })
      .then(function () { setTimeout(function () { $('copy').textContent = 'Copy output'; }, 1600); });
  });
  ['gpu', 'cpu'].forEach(function (d) {
    $('device-' + d).addEventListener('click', function () {
      var s = state[current];
      if (busy || !s.perf) return;
      s.device = d; s.message = readyText(s);
      renderLoader();
    });
  });
  $('load-btn').addEventListener('click', load);
  $('run').addEventListener('click', run);
  $('stop').addEventListener('click', function () { if (worker) sendToWorker({ type: 'stop' }); });
  $('prompt').addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !$('run').disabled) run(); });

  var initial = 'oncotrace';
  try { var q = new URLSearchParams(location.search).get('model'); if (Object.hasOwn(MODELS, q)) initial = q; } catch (e) {}
  select(initial);

  // Tell an embedding page how tall we are, so its iframe can fit the content.
  if (embedded) {
    var postHeight = function () {
      try { window.parent.postMessage({ type: 'playground-frame:height', height: Math.ceil(document.body.getBoundingClientRect().height) }, '/'); } catch (e) {}
    };
    if ('ResizeObserver' in window) new ResizeObserver(postHeight).observe(document.body);
    window.addEventListener('load', postHeight);
    postHeight();
  }
})();
