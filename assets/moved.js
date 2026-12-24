// Forwards a renamed project page to its new address, keeping any query and #anchor.
// Without JavaScript, the page's own refresh tag does the same job.
(function () {
  var link = document.querySelector('link[rel="canonical"]');
  if (link) window.location.replace(new URL(link.href).pathname + window.location.search + window.location.hash);
})();
