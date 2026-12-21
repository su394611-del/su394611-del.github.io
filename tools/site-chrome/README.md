# Shared AI Lab header and footer

Every page on su394611-del.github.io and its project sites uses the same header, section bar and footer.

- **Styles and behaviour** are shared from this repository: `/assets/ailab-chrome.css` and `/assets/ailab-chrome.js`.
  Project sites load them from the same origin, so a change here reaches every site.
- **Markup** is static HTML stamped into each page between marker comments, so it works without
  JavaScript and stays crawlable:

  ```html
  <!-- ailab:head:start --> … <!-- ailab:head:end -->
  <!-- ailab:header:start --> … <!-- ailab:header:end -->
  <!-- ailab:footer:start --> … <!-- ailab:footer:end -->
  ```

## Inquiry form

`/assets/ailab-chrome.js` adds a Formspree inquiry form (endpoint `https://formspree.io/f/xdezegee`) to the
footer of every page with the AI Lab footer, after the "Open to collaboration" box. It is skipped on the Contact
page (which has the same form in its own layout, sent to the same endpoint) and inside iframes. This is the only
contact form on the sites: the script also removes the older iframe contact section from project pages stamped
earlier, and gives the footer form the `#contact` anchor. Styles are in `/assets/ailab-chrome.css` under `.ailab-inquiry`.

Both forms carry a Google reCAPTCHA v2 checkbox (site key in `/assets/ailab-chrome.js`, secret key in Formspree under
the form's Settings → CAPTCHA → Custom reCAPTCHA). Google's script loads only once a visitor starts on a form. Any page
that shows a form must allow reCAPTCHA in its `Content-Security-Policy` meta tag:
`script-src … https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/` and
`frame-src … https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/`. A new page without these
shows the form but can't send it.

## Back to home page link

`/assets/ailab-chrome.js` adds a "Back to home page" link at the top of the footer on every page except the home page.
Styles are in `/assets/ailab-chrome.css` under `.ailab-backhome`.

## Dropdowns in the menu

A header link in `site.json` with a `children` list becomes a dropdown, on desktop and inside the phone menu.
CodeMind uses this to hold CodeMind V2. `/assets/ailab-chrome.js` applies the same CodeMind dropdown to project
pages stamped before this existed, so change both places until those pages are stamped again.

## Changing a link, project or section

1. Edit `site.json`: projects (name, blurb, group, URL), header links, footer links, footer notes,
   and each page's section-bar links (`pages[].nav`).
2. Put a clone of every repository listed in `site.json` side by side in one folder, then run:

   ```sh
   python su394611-del.github.io/tools/site-chrome/build.py --root .
   python su394611-del.github.io/tools/site-chrome/build.py --root . --check   # exit 1 if any page is stale
   ```

3. Commit and push this repository first (it holds the CSS/JS), then the project repositories.

Page kinds: `home` (sticky header), `project` (header plus a sticky section bar with that page's
sections), `page` (sticky header). `embeddable` pages hide the chrome when shown inside an iframe;
`simple` pages move their body padding onto `<main>` so the header and footer run edge to edge.
Bump `version` in `site.json` when the CSS or JS changes, so browsers fetch the new files.
