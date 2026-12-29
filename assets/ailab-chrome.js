/* AI Lab shared site chrome: small enhancements for the stamped header, section bar and footer.
 * Everything works without this file (menus are <details>); this adds closing behaviour,
 * the stuck state of the section bar and the active-section highlight.
 * Vue owns the disclosure state; the stamped links remain usable without JavaScript.
 */
(function () {
  'use strict';
  var doc = document;

  function mountNavigation() {
    var bar = doc.querySelector('.ailab-header .ailab-bar');
    if (!bar || !window.Vue) return;
    var menus = bar.querySelectorAll('details.ailab-dd, details.ailab-menu');
    var controller = doc.createElement('span');
    controller.hidden = true;
    bar.appendChild(controller);
    Vue.createApp({
      render: function () { return null; },
      setup: function () {
        var active = Vue.shallowRef(null);
        Vue.watchEffect(function () {
          menus.forEach(function (menu) { menu.open = active.value === menu; });
        });
        function click(event) {
          var summary = event.target.closest('summary');
          if (summary && Array.from(menus).includes(summary.parentElement)) {
            event.preventDefault();
            active.value = active.value === summary.parentElement ? null : summary.parentElement;
          } else if (!event.target.closest('.ailab-dd, .ailab-menu') || event.target.closest('a')) {
            active.value = null;
          }
        }
        function escape(event) {
          if (event.key === 'Escape' && active.value) {
            active.value.querySelector('summary').focus();
            active.value = null;
          }
        }
        Vue.onMounted(function () {
          doc.addEventListener('click', click);
          doc.addEventListener('keydown', escape);
        });
        Vue.onBeforeUnmount(function () {
          doc.removeEventListener('click', click);
          doc.removeEventListener('keydown', escape);
        });
      }
    }).mount(controller);
  }

  /* Inquiry form in the shared footer, on every page that has the AI Lab footer
   * (this site and the project sites). Skipped on the Contact page, which has its own form,
   * and inside iframes. Sends to Formspree in the background so visitors stay on the page. */
  var INQUIRY_ENDPOINT = 'https://formspree.io/f/xdezegee';

  /* Google reCAPTCHA v2 ("I'm not a robot" checkbox) for both contact forms. The secret key lives in Formspree
   * (form Settings → CAPTCHA → Custom reCAPTCHA), which checks the g-recaptcha-response field. Google's script
   * loads only once a visitor starts using a form, so pages that are only read never contact Google.
   * Every page with a form must allow it in its Content-Security-Policy:
   *   script-src … https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/
   *   frame-src  … https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/ */
  var RECAPTCHA_SITE_KEY = '6LcvQk0uAAAAAK_E4IenfrMkcu7Ke6JgAr40L9WY';
  var captchaScript = null;

  function loadCaptcha() {
    if (captchaScript) return captchaScript;
    captchaScript = new Promise(function (resolve, reject) {
      if (window.grecaptcha && window.grecaptcha.render) { resolve(window.grecaptcha); return; }
      window.__ailabCaptchaReady = function () { resolve(window.grecaptcha); };
      var script = doc.createElement('script');
      script.src = 'https://www.google.com/recaptcha/api.js?onload=__ailabCaptchaReady&render=explicit';
      script.async = true;
      script.onerror = function () { captchaScript = null; script.remove(); reject(new Error('reCAPTCHA did not load')); };
      doc.head.appendChild(script);
    });
    return captchaScript;
  }

  /* Puts the checkbox in `slot` the first time someone focuses or taps inside `form`.
   * Returns { ready(): Promise, token(): string, reset() }. */
  function attachCaptcha(form, slot) {
    var widget = null;
    var rendering = null;
    function ready() {
      if (rendering) return rendering;
      rendering = loadCaptcha().then(function (grecaptcha) {
        if (widget === null) {
          widget = grecaptcha.render(slot, { sitekey: RECAPTCHA_SITE_KEY, theme: 'dark' }); // the site is dark-only
          slot.classList.add('is-ready');
        }
        return grecaptcha;
      }, function (error) { rendering = null; throw error; });
      return rendering;
    }
    function start() {
      ready().catch(function () { /* reported when the visitor presses send */ });
      ['focusin', 'pointerdown'].forEach(function (type) { form.removeEventListener(type, start); });
    }
    ['focusin', 'pointerdown'].forEach(function (type) { form.addEventListener(type, start); });
    return {
      ready: ready,
      token: function () { return widget !== null && window.grecaptcha ? window.grecaptcha.getResponse(widget) : ''; },
      reset: function () { if (widget !== null && window.grecaptcha) window.grecaptcha.reset(widget); }
    };
  }

  window.AILabCaptcha = { attach: attachCaptcha };

  /* Project pages stamped earlier still have their own "contact" section with a second form in an iframe.
   * The footer form replaces it, so there is one contact form per page. */
  function removeOldContactSection() {
    var section = doc.querySelector('section#contact');
    if (section && section.querySelector('iframe[src^="/contact.html"]')) section.remove();
  }

  /* Keep the invitation wording current on project pages stamped earlier. */
  function updateInvite() {
    var text = doc.querySelector('.ailab-invite .ailab-invite-text');
    if (text) text.textContent = 'I invite researchers, engineers, and open-source contributors worldwide to collaborate on AI research, ' +
      'from sparse Mixture-of-Experts models and retrieval to agents and efficient training on consumer-grade and cloud GPUs.';
  }

  function mountInquiryForm() {
    var footer = doc.querySelector('.ailab-footer');
    if (!footer || doc.getElementById('ailab-inquiry')) return;
    if (window.self !== window.top || doc.documentElement.classList.contains('is-embedded')) return;
    if (doc.getElementById('contact-form')) return;
    if (!window.fetch || !window.FormData) return;
    removeOldContactSection();
    updateInvite();

    var section = doc.createElement('section');
    section.className = 'ailab-wrap ailab-inquiry';
    section.id = 'ailab-inquiry';
    section.setAttribute('aria-labelledby', 'ailab-inquiry-title');
    section.innerHTML =
      '<div class="ailab-inquiry-intro"' + (doc.getElementById('contact') ? '' : ' id="contact"') + '>' +
        '<p class="ailab-group-label">Contact me</p>' +
        '<h2 class="ailab-inquiry-title" id="ailab-inquiry-title">Send a message</h2>' +
        '<p class="ailab-inquiry-text">Questions about a project, a collaboration idea or a role: write here and I’ll reply by email.</p>' +
      '</div>' +
      '<form class="fs-form ailab-inquiry-form" action="' + INQUIRY_ENDPOINT + '" method="POST" novalidate>' +
        '<div class="fs-field"><label class="fs-label" for="ailab-inq-name">Name</label>' +
          '<input class="fs-input" id="ailab-inq-name" name="name" autocomplete="name" maxlength="100" required></div>' +
        '<div class="fs-field"><label class="fs-label" for="ailab-inq-email">Email Address</label>' +
          '<input class="fs-input" id="ailab-inq-email" name="email" type="email" autocomplete="email" maxlength="200" required></div>' +
        '<div class="fs-field"><label class="fs-label" for="ailab-inq-number">Phone Number <span>(optional)</span></label>' +
          '<input class="fs-input" id="ailab-inq-number" name="number" type="tel" autocomplete="tel" maxlength="40"></div>' +
        '<div class="fs-field ailab-inquiry-wide"><label class="fs-label" for="ailab-inq-message">Inquiry Message</label>' +
          '<textarea class="fs-textarea" id="ailab-inq-message" name="message" rows="4" maxlength="5000" required></textarea></div>' +
        '<input type="hidden" name="page">' +
        '<input type="hidden" name="_subject">' +
        '<div class="ailab-inquiry-trap" aria-hidden="true"><label>Leave this empty <input type="text" name="_gotcha" tabindex="-1" autocomplete="off"></label></div>' +
        '<div class="ailab-captcha ailab-inquiry-wide"></div>' +
        '<div class="fs-button-group ailab-inquiry-wide">' +
          '<button class="fs-button" type="submit">Submit</button>' +
          '<p class="ailab-inquiry-status" role="status" aria-live="polite">Sent via Formspree. Your details are only used to reply to you.</p>' +
        '</div>' +
      '</form>';

    var invite = footer.querySelector('.ailab-invite');
    if (invite) invite.parentNode.insertBefore(section, invite.nextSibling);
    else footer.insertBefore(section, footer.firstChild);

    var form = section.querySelector('form');
    var status = section.querySelector('.ailab-inquiry-status');
    var button = section.querySelector('.fs-button');
    var note = status.textContent;
    var captcha = attachCaptcha(form, section.querySelector('.ailab-captcha'));

    function setStatus(text, kind) {
      status.textContent = text;
      status.className = 'ailab-inquiry-status' + (kind ? ' is-' + kind : '');
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      // A value made only of spaces passes "required", so trim before checking.
      ['name', 'email', 'message'].forEach(function (key) { form.elements[key].value = form.elements[key].value.trim(); });
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      if (!captcha.token()) {
        captcha.ready().then(function () {
          setStatus('Please tick “I’m not a robot”, then press Submit.', 'error');
        }, function () {
          setStatus('The spam check couldn’t load. Please reload the page or turn off any content blocker, then try again.', 'error');
        });
        return;
      }
      form.elements.page.value = location.origin + location.pathname; // no query string or #fragment
      form.elements._subject.value = 'AI Lab inquiry: ' + (doc.title || location.pathname);
      button.disabled = true;
      setStatus('Sending…');
      fetch(INQUIRY_ENDPOINT, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } })
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          form.reset();
          setStatus('Thank you! Your message has been sent. I’ll get back to you by email.', 'success');
        })
        .catch(function () {
          setStatus('Sorry, the message could not be sent. Please try again or use the Contact page.', 'error');
        })
        .then(function () { captcha.reset(); button.disabled = false; }); // a reCAPTCHA token works only once
    });
    form.addEventListener('input', function () {
      if (status.classList.contains('is-error')) setStatus(note);
    });
  }

  /* "Back to top". The link points at the header, which is sticky and therefore always in view, so the
   * browser has nothing to scroll to. Scroll the page itself and move keyboard focus to the header. */
  function wireBackToTop() {
    doc.addEventListener('click', function (event) {
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      var link = event.target.closest && event.target.closest('a.ailab-top-link[href^="#"]');
      if (!link) return;
      event.preventDefault();
      var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, left: 0, behavior: calm ? 'auto' : 'smooth' });
      var brand = doc.querySelector('.ailab-brand');
      if (brand) brand.focus({ preventScroll: true });
    });
  }

  /* "Back to home page" link where the page content ends, on every page of this site and the
   * project sites except the home page itself. Hidden with the footer inside iframes. */
  function mountHomeLink() {
    var footer = doc.querySelector('.ailab-footer');
    if (!footer || footer.querySelector('.ailab-backhome')) return;
    if (/^\/(index\.html)?$/.test(location.pathname)) return;
    var nav = doc.createElement('nav');
    nav.className = 'ailab-wrap ailab-backhome';
    nav.setAttribute('aria-label', 'Back to home page');
    nav.innerHTML = '<a class="ailab-invite-cta" href="/"><span aria-hidden="true">←</span> Back to home page</a>';
    footer.insertBefore(nav, footer.firstChild);
  }

  /* Pages stamped before CodeMind became a dropdown (the project sites) still have a plain CodeMind link.
   * Turn it into the same dropdown that tools/site-chrome/build.py writes; newer pages are left alone. */
  function upgradeCodeMindLink(list, mobile) {
    if (!list || list.querySelector('[data-menu="codemind"]')) return;
    var link = list.querySelector('a.ailab-link[href="/codemind/"]');
    if (!link) return;
    var old = list.querySelector('a.ailab-link[href="/codemind/v2/"]');
    if (old) old.remove();
    var path = location.pathname.toLowerCase();
    var current = path.indexOf('/codemind/v2/') === 0 || path.indexOf('/code-mind-v2/') === 0 ? 'v2' : /^\/code-?mind\//.test(path) ? 'v1' : '';
    var mark = function (key) { return current === key ? ' aria-current="page"' : ''; };
    var box = doc.createElement('details');
    box.className = mobile ? 'ailab-sub' : 'ailab-dd ailab-dd-sm';
    box.setAttribute('data-menu', 'codemind');
    box.innerHTML =
      '<summary class="ailab-link' + (current ? ' is-current' : '') + '">CodeMind<svg class="ailab-chev" aria-hidden="true" viewBox="0 0 12 12" ' +
        'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></summary>' +
      '<div class="' + (mobile ? 'ailab-sub-panel' : 'ailab-dd-panel') + '"><ul>' +
        '<li><a class="ailab-proj" href="/Code-Mind-V2/"' + mark('v2') + '>CodeMind V2<small>Source-available, 23 December 2026</small></a></li>' +
        '<li><a class="ailab-proj" href="/codemind/"' + mark('v1') + '>CodeMind<small>First release: overview and results</small></a></li>' +
      '</ul></div>';
    link.parentNode.replaceChild(box, link);
  }

  /* Pages stamped before the project was named MedSparse OncoTrace (the project sites) still say OncoTrace.
   * Show the full name in their menus and footer, as tools/site-chrome/build.py writes it. */
  function upgradeOncoTraceName() {
    doc.querySelectorAll('.ailab-link[href="/oncotrace/"], .ailab-proj[href="/oncotrace/"], .ailab-col-projects a[href="/oncotrace/"], footer a[href="/oncotrace/"]').forEach(function (a) {
      var text = a.firstChild;
      if (text && text.nodeType === 3 && text.nodeValue.trim() === 'OncoTrace') text.nodeValue = text.nodeValue.replace('OncoTrace', 'MedSparse OncoTrace');
    });
  }

  /* Pages stamped earlier label the footer link "ORCID record". Show the iD itself, as build.py writes it. */
  function upgradeOrcidLabel() {
    doc.querySelectorAll('footer a[href="https://orcid.org/0009-0008-1660-1544"]').forEach(function (a) {
      var text = a.firstChild;
      if (text && text.nodeType === 3 && text.nodeValue.trim() === 'ORCID record') text.nodeValue = text.nodeValue.replace('ORCID record', 'ORCID 0009-0008-1660-1544');
    });
  }

  /* Pages stamped before the directory reached 15 projects (the project sites) are missing entries.
   * Bring their Projects menu, phone menu and footer list up to what tools/site-chrome/build.py writes. */
  function upgradeProjectLists() {
    var hf = 'https://huggingface.co/sudhanshu42844/medsparse-healthcare-miriad-sft';
    var extra = [
      [hf, 'MedSparse MIRIAD SFT', 'Medical Q&A checkpoint, on Hugging Face'],
      ['/oncotrace/', 'MedSparse OncoTrace', 'Launched on 7 December 2026'],
      ['/Code-Mind-V2/', 'CodeMind V2', 'Source-available, 23 December 2026'],
      ['/codemind/', 'CodeMind', 'Coding model']
    ];
    // Pages stamped with "hide" in tools/site-chrome/site.json leave CodeMind out of the menus and footer.
    if (doc.querySelector('.ailab-header[data-hide~="codemind"]')) {
      extra = extra.filter(function (item) { return !/^\/code-?mind/i.test(item[0]); });
    }
    function add(ul, item, cls, blurb) {
      if (!ul || ul.querySelector('a[href="' + item[0] + '"]')) return;
      var li = doc.createElement('li'), a = doc.createElement('a');
      if (cls) a.className = cls;
      a.href = item[0];
      a.textContent = item[1];
      if (item[0] === hf) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        var arrow = doc.createElement('span');
        arrow.className = 'ailab-ext';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = ' ↗';
        a.appendChild(arrow);
      }
      if (blurb) a.appendChild(doc.createElement('small')).textContent = item[2];
      li.appendChild(a);
      ul.appendChild(li);
    }
    var all = doc.querySelector('.ailab-dd-all');
    if (all) {
      all.firstChild.nodeValue = 'Browse all 15 projects ';
      var panel = all.parentNode;
      var old = panel.querySelector('a[href="/codemind/v2/"]');
      if (old) old.setAttribute('href', '/Code-Mind-V2/');
      add(panel.querySelector('.ailab-dd-group ul'), extra[0], 'ailab-proj', true);
    }
    var phone = doc.querySelector('.ailab-menu-panel > ul');
    var foot = doc.querySelector('.ailab-col-projects ul');
    extra.forEach(function (item) {
      add(phone, item, 'ailab-proj', true);
      add(foot, item, '', false);
    });
  }

  /* Keep a #section link on target. Embedded frames load and grow after the jump, which used to leave the
   * visitor far from the section they asked for. Stops at the first sign of the visitor scrolling. */
  function holdAnchor() {
    var target = null, timer = 0, frame = 0;
    var observer = 'ResizeObserver' in window ? new ResizeObserver(align) : null;
    function align() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(function () {
        if (target) target.scrollIntoView({ block: 'start', behavior: 'instant' });
      });
    }
    function release() {
      target = null;
      clearTimeout(timer);
      if (observer) observer.disconnect();
    }
    function hold(hash, jump) {
      release();
      var id = '';
      try { id = decodeURIComponent((hash || '').slice(1)); } catch (e) { return; }
      var el = id && doc.getElementById(id);
      if (!el || el.closest('.ailab-header')) return;
      target = el;
      if (observer) observer.observe(doc.body);
      if (jump) align();
      timer = setTimeout(release, 5000);
    }
    ['wheel', 'touchmove', 'keydown', 'pointerdown'].forEach(function (type) {
      window.addEventListener(type, release, { passive: true, capture: true });
    });
    doc.addEventListener('click', function (event) {
      var link = event.target.closest && event.target.closest('a[href^="#"]');
      if (link && !event.defaultPrevented) setTimeout(function () { hold(link.getAttribute('href'), false); }, 700);
    });
    if (location.hash.length > 1) hold(location.hash, true);
  }

  /* Code blocks and wide tables scroll sideways; make them reachable with the keyboard (Safari does not do this itself). */
  function focusScrollers() {
    doc.querySelectorAll('pre, div, section').forEach(function (el) {
      if (el.scrollWidth <= el.clientWidth + 1 || !el.clientWidth) return;
      if (el.hasAttribute('tabindex') || el.closest('.ailab-header, .ailab-subnav, .ailab-footer')) return;
      if (!/auto|scroll/.test(getComputedStyle(el).overflowX)) return;
      if (el.querySelector('a[href], button, input, select, textarea, [tabindex]')) return;
      el.tabIndex = 0;
      el.classList.add('ailab-scroller');
    });
  }

  function ready(fn) {
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', fn); else fn();
  }

  ready(function () {
    mountInquiryForm();
    wireBackToTop();
    mountHomeLink();
    upgradeCodeMindLink(doc.querySelector('.ailab-nav'), false);
    upgradeCodeMindLink(doc.querySelector('.ailab-menu-links'), true);
    upgradeProjectLists();
    upgradeOncoTraceName();
    upgradeOrcidLabel();
    mountNavigation();
    holdAnchor();
    focusScrollers();
    var resizing = 0;
    window.addEventListener('resize', function () { clearTimeout(resizing); resizing = setTimeout(focusScrollers, 200); });
    var bar = doc.querySelector('.ailab-subnav');
    var header = doc.querySelector('.ailab-header');
    if (!bar || !('IntersectionObserver' in window)) return;

    // Show the small AI Lab mark in the section bar once the main header has scrolled away.
    if (header) {
      new IntersectionObserver(function (entries) {
        bar.classList.toggle('is-stuck', !entries[0].isIntersecting);
      }).observe(header);
    }

    // Highlight the section currently in view.
    var links = Array.prototype.slice.call(bar.querySelectorAll('.ailab-subnav-links a[href^="#"]'));
    var strip = bar.querySelector('.ailab-subnav-links');
    var byId = {};
    var targets = [];
    links.forEach(function (a) {
      var id = decodeURIComponent(a.getAttribute('href').slice(1));
      var el = id && doc.getElementById(id);
      if (el) { byId[id] = a; targets.push(el); }
    });
    if (!targets.length) return;
    var visible = {};
    var current = null;
    function setActive(id) {
      if (id === current) return;
      current = id;
      links.forEach(function (a) { a.classList.remove('is-active'); a.removeAttribute('aria-current'); });
      var a = id && byId[id];
      if (!a) return;
      a.classList.add('is-active');
      a.setAttribute('aria-current', 'location');
      // Keep the active link visible in the horizontal strip without moving the page.
      if (strip && strip.scrollWidth > strip.clientWidth) {
        var left = a.offsetLeft - strip.clientWidth / 2 + a.offsetWidth / 2;
        strip.scrollTo({ left: Math.max(0, left), behavior: 'auto' });
      }
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { visible[en.target.id] = en.isIntersecting; });
      var pick = null;
      for (var i = 0; i < targets.length; i++) { if (visible[targets[i].id]) { pick = targets[i].id; break; } }
      if (pick || window.scrollY < 200) setActive(pick);
    }, { rootMargin: '-80px 0px -55% 0px', threshold: 0 });
    targets.forEach(function (el) { io.observe(el); });
  });
})();
