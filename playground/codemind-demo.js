// CodeMind live demo for the playground (2026-12-02).
// The model (1.54B parameters, 7.1 GB) is too large to run in a browser tab, so this
// widget sends the code before and after the cursor to a small API on a Hugging Face
// Space and streams the filled-in middle back. No inline handlers (CSP: script-src 'self').
(function () {
  "use strict";
  var root = document.getElementById("cm-demo");
  if (!root) return;
  var API = (root.getAttribute("data-api") || "").replace(/\/+$/, "");
  var $ = function (id) { return document.getElementById(id); };
  var prefixEl = $("cm-prefix"), suffixEl = $("cm-suffix"), runBtn = $("cm-run"), stopBtn = $("cm-stop");
  var statusEl = $("cm-status"), out = $("cm-output"), timeEl = $("cm-time");
  var maxEl = $("cm-max"), maxOut = $("cm-max-out"), tempEl = $("cm-temp"), tempOut = $("cm-temp-out");

  if (!API) {   // no backend configured yet: show a short notice instead of a dead form
    root.classList.add("cm-offline");
    var st = document.getElementById("cm-status");
    if (st) st.textContent = "The live demo server is not online yet. In the meantime, run CodeMind in Colab below.";
    return;
  }

  var EXAMPLES = {
    Python: ["def is_palindrome(s: str) -> bool:\n    \"\"\"Return True if s reads the same forwards and backwards.\"\"\"\n    ",
             "\n\n\nprint(is_palindrome(\"racecar\"))\n"],
    JavaScript: ["function sumEven(numbers) {\n  // Return the sum of the even numbers in the array.\n  ",
                 "\n}\n\nconsole.log(sumEven([1, 2, 3, 4]));\n"],
    TypeScript: ["function capitalize(word: string): string {\n  ",
                 "\n}\n\nconsole.log(capitalize(\"codemind\"));\n"],
    Java: ["public class MathUtil {\n    /** Returns the factorial of n. */\n    public static long factorial(int n) {\n        ",
           "\n    }\n}\n"]
  };

  var ready = false, busy = false, ctrl = null, polls = 0;

  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = "status" + (kind ? " " + kind : "");
  }
  function updateRun() { runBtn.disabled = !ready || busy; }
  function showOutput(middle, placeholder) {
    out.textContent = "";
    if (placeholder) {
      var ph = document.createElement("span"); ph.className = "placeholder"; ph.textContent = placeholder;
      out.appendChild(ph); return null;
    }
    var a = document.createElement("span"); a.className = "prompt"; a.textContent = prefixEl.value;
    var m = document.createElement("span"); m.className = "cm-mid"; m.textContent = middle || "";
    var b = document.createElement("span"); b.className = "prompt"; b.textContent = suffixEl.value;
    out.appendChild(a); out.appendChild(m); out.appendChild(b);
    return m;
  }

  // ---- wake the Space and wait until the model is loaded --------------------------
  function checkHealth() {
    fetch(API + "/api/health", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (h) {
        if (h.status === "ready") {
          ready = true; updateRun();
          setStatus("Ready. CodeMind is running on the demo server.", "ok");
        } else if (h.status === "error") {
          setStatus("The demo server could not load the model. Try the Colab notebook below.", "err");
        } else {
          setStatus("Loading the 7.1 GB model on the demo server… (" + (++polls * 5) + " s)");
          setTimeout(checkHealth, 5000);
        }
      })
      .catch(function () {
        // A sleeping Space answers with its own start-up page (no CORS) until it is up.
        polls++;
        if (polls > 72) { setStatus("The demo server is not responding. Try again later or use Colab below.", "err"); return; }
        setStatus("Waking up the demo server… this can take a few minutes after it has been idle (" + polls * 5 + " s)");
        setTimeout(checkHealth, 5000);
      });
  }

  // ---- stream a completion ----------------------------------------------------------
  function run() {
    if (!ready || busy) return;
    if (!prefixEl.value && !suffixEl.value) { setStatus("Type some code before or after the cursor first.", "err"); return; }
    busy = true; updateRun(); stopBtn.hidden = false; timeEl.textContent = "";
    var mid = showOutput("", null), text = "", t0 = Date.now(), buf = "";
    setStatus("Generating… the first tokens take a few seconds on a CPU.");
    ctrl = new AbortController();
    fetch(API + "/api/complete", {
      method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prefix: prefixEl.value, suffix: suffixEl.value,
                             max_new_tokens: +maxEl.value, temperature: +tempEl.value })
    }).then(function (r) {
      if (r.status === 503) { ready = false; polls = 0; checkHealth(); throw new Error("The model is still loading."); }
      if (!r.ok || !r.body) throw new Error("The demo server returned HTTP " + r.status + ".");
      var reader = r.body.getReader(), dec = new TextDecoder();
      function pump() {
        return reader.read().then(function (res) {
          if (res.done) return;
          buf += dec.decode(res.value, { stream: true });
          var parts = buf.split("\n\n"); buf = parts.pop();
          parts.forEach(function (ev) {
            var line = ev.split("\n").filter(function (l) { return l.indexOf("data: ") === 0; })[0];
            if (!line) return;
            var msg = JSON.parse(line.slice(6));
            if (msg.text) { text += msg.text; mid.textContent = text; timeEl.textContent = ((Date.now() - t0) / 1000).toFixed(1) + " s"; }
            if (msg.error) throw new Error(msg.error);
            if (msg.done) {
              timeEl.textContent = msg.seconds + " s on the server";
              setStatus(text ? "Done. The highlighted code is CodeMind's completion." : "CodeMind returned an empty completion; try more context.", text ? "ok" : "");
            }
          });
          return pump();
        });
      }
      return pump();
    }).catch(function (e) {
      if (e.name === "AbortError") setStatus("Stopped.");
      else setStatus(e.message || "Request failed.", "err");
    }).then(function () { busy = false; ctrl = null; stopBtn.hidden = true; updateRun(); });
  }

  // ---- wiring -----------------------------------------------------------------------
  var chips = $("cm-examples");
  Object.keys(EXAMPLES).forEach(function (lang, i) {
    var b = document.createElement("button");
    b.type = "button"; b.className = "chip"; b.textContent = lang;
    b.addEventListener("click", function () {
      prefixEl.value = EXAMPLES[lang][0]; suffixEl.value = EXAMPLES[lang][1];
      showOutput(null, "Press Complete to fill in the code between the two boxes.");
    });
    chips.appendChild(b);
    if (i === 0) { prefixEl.value = EXAMPLES[lang][0]; suffixEl.value = EXAMPLES[lang][1]; }
  });
  function syncOut() { maxOut.textContent = maxEl.value; tempOut.textContent = (+tempEl.value).toFixed(2); }
  maxEl.addEventListener("input", syncOut); tempEl.addEventListener("input", syncOut); syncOut();
  runBtn.addEventListener("click", run);
  stopBtn.addEventListener("click", function () { if (ctrl) ctrl.abort(); });

  // Only contact the Space once the demo is on screen, so the playground stays fast.
  var started = false;
  function start() { if (!started) { started = true; setStatus("Connecting to the demo server…"); checkHealth(); } }
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) { io.disconnect(); start(); } }, { rootMargin: "200px" });
    io.observe(root);
  } else { start(); }
})();
