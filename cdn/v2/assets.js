/**
 * Version 2 of the AI Lab public asset catalog.
 * import { assets } from this module and use the URL for the asset you need.
 * Each URL is pinned to a Git commit. Publish a new catalog version to update it.
 * The shared navigation assets still require their corresponding site markup.
 */

export const revision = "e86da3fc2c6f8baa11171d4a5143854c44a22c75";

const cdn = `https://cdn.jsdelivr.net/gh/su394611-del/su394611-del.github.io@${revision}`;

export const assets = Object.freeze({
  navigationStyles: `${cdn}/assets/ailab-chrome.css`,
  navigationScript: `${cdn}/assets/ailab-chrome.js`,
  embedModeScript: `${cdn}/assets/embed-mode.js`,
  favicon: `${cdn}/assets/favicon.svg`,
});
