/* CodeMind V2 dropdown: close on an outside click, on Escape and after choosing a link. */
(function () {
  var openMenus = function () { return document.querySelectorAll('.cmv2[open]'); };
  document.addEventListener('click', function (event) {
    openMenus().forEach(function (menu) {
      var link = event.target.closest && event.target.closest('.cmv2-panel a');
      if (!menu.contains(event.target) || link) menu.open = false;
    });
  });
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    openMenus().forEach(function (menu) {
      var hadFocus = menu.contains(document.activeElement);
      menu.open = false;
      if (hadFocus) menu.querySelector('summary').focus();
    });
  });
})();
