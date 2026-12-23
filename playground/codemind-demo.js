// CodeMind live demos (V1 and V2): each sends the code around the cursor to its own Gradio
// app on a Hugging Face ZeroGPU Space and shows the filled-in middle. If no GPU answers within
// GPU_WAIT, or the GPU call fails, it asks the Space's CPU copy and shows whichever is first.
(function () {
  "use strict";
  function setup(prefix, name, EXAMPLES) {
    var root = document.getElementById(prefix + "-demo");
    if (!root) return;
    var CALL = root.getAttribute("data-api").replace(/\/+$/, "") + "/gradio_api/call/";
    var $ = function (id) { return document.getElementById(prefix + "-" + id); };
    var prefixEl = $("prefix"), suffixEl = $("suffix"), runBtn = $("run"), stopBtn = $("stop");
    var statusEl = $("status"), out = $("output"), timeEl = $("time"), maxEl = $("max"), maxOut = $("max-out");
    var WAKE_LIMIT = 60;   // 60 tries, 5 s apart
    var GPU_WAIT = 8000;
    var ctrl = null;

    function setStatus(text, kind) {
      statusEl.textContent = text;
      statusEl.className = "status" + (kind ? " " + kind : "");
    }
    function span(cls, text) {
      var s = document.createElement("span"); s.className = cls; s.textContent = text; return s;
    }
    function placeholder(text) { out.textContent = ""; out.appendChild(span("placeholder", text)); }
    function wait(ms, signal) {
      return new Promise(function (ok, fail) {
        var t = setTimeout(ok, ms);
        signal.addEventListener("abort", function () { clearTimeout(t); fail(new DOMException("Stopped", "AbortError")); });
      });
    }

    // A sleeping Space answers without CORS headers or with a 5xx until it is up, so retry.
    function submit(api, body, signal, tries) {
      return fetch(CALL + api, { method: "POST", signal: signal, headers: { "Content-Type": "application/json" }, body: body })
        .then(function (r) {
          if (r.ok) return r.json();
          var e = new Error("The demo server returned HTTP " + r.status + "."); e.retry = r.status >= 500; throw e;
        }, function (e) { if (e.name !== "AbortError") e.retry = true; throw e; })
        .catch(function (e) {
          if (!e.retry) throw e;
          if (tries >= WAKE_LIMIT) throw new Error("The demo server is not responding. Try again later, or use Colab below.");
          setStatus("Waking up the demo server… this can take a few minutes after it has been idle (" + tries * 5 + " s)");
          return wait(5000, signal).then(function () { return submit(api, body, signal, tries + 1); });
        });
    }

    function parseEvent(block) {
      var ev = { name: "", data: "" };
      block.split(/\r?\n/).forEach(function (l) {
        if (l.indexOf("event:") === 0) ev.name = l.slice(6).trim();
        if (l.indexOf("data:") === 0) ev.data += l.slice(5).trim();
      });
      return ev;
    }
    function errorText(data) {
      var msg = "";
      try { var d = JSON.parse(data); msg = typeof d === "string" ? d : (d && (d.error || d.message)) || ""; } catch (e) { msg = ""; }
      msg = String(msg).replace(/<[^>]*>/g, "");
      return msg || "The demo could not finish this request. Try again later, or use Colab below.";
    }
    function read(api, id, signal) {
      return fetch(CALL + api + "/" + encodeURIComponent(id), { signal: signal }).then(function (r) {
        if (!r.ok || !r.body) throw new Error("The demo server returned HTTP " + r.status + ".");
        var reader = r.body.getReader(), dec = new TextDecoder(), buf = "";
        return (function pump() {
          return reader.read().then(function (res) {
            buf += res.done ? "\n\n" : dec.decode(res.value, { stream: true });
            var parts = buf.split(/\r?\n\r?\n/); buf = parts.pop();
            for (var i = 0; i < parts.length; i++) {
              var ev = parseEvent(parts[i]);
              if (ev.name === "complete") return JSON.parse(ev.data);
              if (ev.name === "error") throw new Error(errorText(ev.data));
            }
            if (res.done) throw new Error("The connection closed before the completion arrived. Try again.");
            return pump();
          });
        })();
      });
    }

    function gpuOrCpu(id, body, signal) {
      return new Promise(function (ok, fail) {
        var cpuStarted = false, done = false;
        function finish(device) { return function (data) { done = true; ok({ data: data, device: device }); }; }
        function startCpu() {
          if (cpuStarted || done || signal.aborted) return;
          cpuStarted = true;
          setStatus("No GPU is free right now, so " + name + " is running on a CPU. This is slower…");
          submit("complete_cpu", body, signal, 0)
            .then(function (r) { return read("complete_cpu", r.event_id, signal); })
            .then(finish("CPU"), fail);
        }
        var timer = setTimeout(startCpu, GPU_WAIT);
        signal.addEventListener("abort", function () { clearTimeout(timer); });
        read("complete", id, signal).then(finish("GPU"), function (e) {
          clearTimeout(timer);
          if (e.name === "AbortError") fail(e); else startCpu();
        });
      });
    }

    function run() {
      if (ctrl) return;
      var before = prefixEl.value, after = suffixEl.value;
      if (!before.trim() && !after.trim()) { setStatus("Type some code before or after the cursor first.", "err"); return; }
      ctrl = new AbortController();
      var signal = ctrl.signal;
      runBtn.disabled = true; stopBtn.hidden = false; timeEl.textContent = "";
      placeholder("Waiting for the completion…");
      setStatus("Sending to the demo server…");
      var body = JSON.stringify({ data: [before, after, +maxEl.value] });
      submit("complete", body, signal, 0).then(function (r) {
        setStatus("Waiting for a GPU…");
        return gpuOrCpu(r.event_id, body, signal);
      }).then(function (res) {
        var text = res.data[0] || "";
        out.textContent = "";
        out.appendChild(span("prompt", before)); out.appendChild(span("cm-mid", text)); out.appendChild(span("prompt", after));
        timeEl.textContent = res.data[1] + " s on the " + res.device;
        setStatus(text ? "Done. The highlighted code is " + name + "'s completion. Check it before you use it."
                       : name + " returned an empty completion. Try adding more context.", text ? "ok" : "");
      }).catch(function (e) {
        placeholder("The completion appears here, highlighted between your code.");
        if (e.name === "AbortError") setStatus("Stopped."); else setStatus(e.message || "Request failed.", "err");
      }).then(function () { ctrl = null; runBtn.disabled = false; stopBtn.hidden = true; });
    }

    Object.keys(EXAMPLES).forEach(function (lang, i) {
      function use() { prefixEl.value = EXAMPLES[lang][0]; suffixEl.value = EXAMPLES[lang][1]; }
      var b = document.createElement("button");
      b.type = "button"; b.className = "chip"; b.textContent = lang;
      b.addEventListener("click", function () { use(); if (!ctrl) { placeholder("Press Complete to fill in the code between the two boxes."); setStatus(""); } });
      $("examples").appendChild(b);
      if (i === 0) use();
    });
    function syncOut() { maxOut.textContent = maxEl.value; }
    maxEl.addEventListener("input", syncOut); syncOut();
    runBtn.addEventListener("click", run);
    stopBtn.addEventListener("click", function () { if (ctrl) ctrl.abort(); });
  }

  // V1 writes the line's indentation itself, so its examples stop at the line break.
  setup("cm", "CodeMind V1", {
    Python: ["def cart_total(items, discount=0.0):\n    total = 0.0\n    for item in items:\n",
             "    return round(total, 2)\n"],
    JavaScript: ["function sumEven(numbers) {\n  let sum = 0;\n  for (const n of numbers) {\n",
                 "  }\n  return sum;\n}\n"],
    TypeScript: ["function longest(words: string[]): string {\n  let best = \"\";\n  for (const word of words) {\n",
                 "  }\n  return best;\n}\n"],
    Java: ["public static long factorial(int n) {\n    long result = 1;\n    for (int i = 2; i <= n; i++) {\n",
           "    }\n    return result;\n}\n"]
  });
  setup("cm2", "CodeMind V2", {
    Python: ["def cart_total(items, discount=0.0):\n    total = 0.0\n    for item in items:\n        ",
             "\n    return round(total, 2)\n"],
    JavaScript: ["function sumEven(numbers) {\n  let sum = 0;\n  for (const n of numbers) {\n    ",
                 "\n  }\n  return sum;\n}\n"],
    TypeScript: ["function capitalize(word: string): string {\n  if (!word) return word;\n  return ",
                 ";\n}\n\nconsole.log(capitalize(\"codemind\"));\n"],
    Java: ["public static long factorial(int n) {\n    long result = 1;\n    for (int i = 2; i <= n; i++) {\n        ",
           "\n    }\n    return result;\n}\n"]
  });
})();
