/* Draws the diagrams on a page and adds the controls from view.js.
   - <div class="dia"><pre class="mermaid" data-label="Name" data-w="900" data-h="600">source</pre></div>
     Mermaid is loaded only when such a diagram is about to scroll into view. data-w and data-h reserve its space.
   - <svg data-dia="Name"> hand-drawn figures get the same controls, without Mermaid. */
(function () {
  var here = document.currentScript.src, library = null, queue = Promise.resolve(), count = 0;
  var each = function (q, fn, root) { Array.prototype.forEach.call((root || document).querySelectorAll(q), fn); };

  function load() {
    return library || (library = new Promise(function (ok, fail) {
      var s = document.createElement('script');
      s.src = new URL('mermaid.min.js', here).href;
      s.onload = function () { setUp(window.mermaid); ok(window.mermaid); };
      s.onerror = function () { library = null; fail(new Error('Mermaid did not load')); };
      document.head.append(s);
    }));
  }
  function setUp(mermaid) {
    var box = '#122338', line = '#7be2f0', text = '#eef5ff', edge = '#4a6a8a', dark = '#0a1626';
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', theme: 'base',
      flowchart: { useMaxWidth: false, wrappingWidth: 260, subGraphTitleMargin: { top: 4, bottom: 18 } }, sequence: { useMaxWidth: false }, class: { useMaxWidth: false }, er: { useMaxWidth: false },
      themeVariables: {
        darkMode: true, background: dark, fontFamily: 'Inter, "Segoe UI", Arial, sans-serif', fontSize: '15px',
        primaryColor: box, primaryTextColor: text, primaryBorderColor: edge, secondaryColor: '#14324a', tertiaryColor: '#0e1c31',
        mainBkg: box, nodeBorder: edge, lineColor: line, textColor: text, clusterBkg: '#0e1c31', clusterBorder: '#2b4360', titleColor: '#aabed5',
        edgeLabelBackground: '#1b3048', nodeTextColor: text,
        actorBkg: box, actorBorder: edge, actorTextColor: text, actorLineColor: edge, signalColor: line, signalTextColor: text,
        labelBoxBkgColor: '#14324a', labelBoxBorderColor: edge, labelTextColor: text, loopTextColor: '#aabed5', sequenceNumberColor: '#06111f',
        noteBkgColor: '#14324a', noteTextColor: text, classText: text,
        attributeBackgroundColorOdd: '#0e1c31', attributeBackgroundColorEven: box, rowOdd: '#0e1c31', rowEven: box
      }
    });
  }

  /* Mermaid measures text while it draws, so it needs a visible place to work. A tab can be closed at any
     moment, so diagrams are drawn off screen and then moved into the page. */
  function draw(pre) {
    var view = pre.closest('.dia'), label = pre.getAttribute('data-label') || 'Diagram', stage;
    queue = queue.then(load).then(function (mermaid) {
      return document.fonts.ready.then(function () {
        stage = document.createElement('div');
        stage.className = 'dia dia-stage';
        stage.setAttribute('aria-hidden', 'true');
        stage.innerHTML = '<pre class="mermaid" data-processed="true"></pre>';
        document.body.append(stage);
        return mermaid.render('dia-svg-' + (++count), pre.textContent.trim(), stage.firstChild);
      });
    }).then(function (result) {
      stage.remove();
      pre.innerHTML = result.svg;
      pre.setAttribute('data-processed', 'true');
      view.classList.remove('is-waiting');
      var svg = pre.querySelector('svg');
      svg.setAttribute('role', 'group');
      svg.setAttribute('aria-label', label);
      view.style.minHeight = '';
      controls(svg, view, label);
    }).catch(function (e) {
      /* Show the readable source instead. */
      if (stage) stage.remove();
      view.classList.remove('is-waiting');
      view.style.minHeight = '';
      if (!pre.querySelector('svg')) pre.classList.add('is-source');
      console.warn('Diagram not drawn: ' + label, e);
    });
  }
  function controls(svg, view, label) {
    try { window.diagramView(svg, view, label); } catch (e) { console.warn('Diagram controls unavailable: ' + label, e); }
  }

  /* Tabs */
  each('.dia-set', function (set) {
    var list = set.querySelector('.dia-tabs');
    if (!list) return;
    var tabs = Array.prototype.slice.call(list.children);
    var open = function (tab, focus) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute('aria-selected', on);
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
      });
      if (focus) tab.focus();
    };
    tabs.forEach(function (tab, i) {
      tab.addEventListener('click', function () { open(tab); });
      tab.addEventListener('keydown', function (e) {
        var to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        open(tabs[(to + tabs.length) % tabs.length], true);
      });
    });
    list.hidden = false;
    open(tabs[0]);
  });

  /* Hand-drawn figures */
  each('svg[data-dia]', function (svg, i) {
    var view = document.createElement('div'), title = svg.querySelector('title'), label = svg.getAttribute('data-dia');
    if (!svg.id) svg.id = 'dia-drawing-' + i;
    view.className = 'dia';
    view.tabIndex = 0;
    view.setAttribute('role', 'region');
    view.setAttribute('aria-label', 'Diagram: ' + label);
    svg.parentNode.classList.add('has-live-dia');
    svg.parentNode.insertBefore(view, svg);
    view.append(svg);
    svg.setAttribute('role', 'group');
    /* The browser shows <title> as a tooltip over the whole figure. The label says the same. */
    svg.removeAttribute('aria-labelledby');
    svg.setAttribute('aria-label', label);
    if (title) title.remove();
    controls(svg, view, label);
  });

  /* Mermaid diagrams */
  var soon = window.IntersectionObserver && new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      soon.unobserve(e.target);
      draw(e.target.querySelector('pre.mermaid'));
    });
  }, { rootMargin: '700px 0px' });
  each('.dia pre.mermaid', function (pre) {
    var view = pre.closest('.dia');
    if (!soon) { draw(pre); return; }
    view.classList.add('is-waiting');
    var w = +pre.getAttribute('data-w'), h = +pre.getAttribute('data-h');
    if (w && h) {
      var room = Math.max(120, (view.clientWidth || view.closest('.dia-set, main, body').clientWidth) - 40);
      view.style.minHeight = Math.min(Math.max(room, Math.min(w, Math.max(340, w * 0.62))), w) / w * h + 40 + 'px';
    }
    soon.observe(view);
  });
})();
