/* Fit the OncoTrace playground iframe to its content height (messages from the same-origin frame only). */
(function () {
  'use strict';
  var frame = document.getElementById('onco-play-frame');
  if (!frame) return;
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
    var d = e.data || {};
    if (d.type !== 'oncotrace-playground:height' || !(d.height > 200) || d.height > 6000) return;
    frame.style.height = (d.height + 4) + 'px';
  });
})();
