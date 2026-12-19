// The script on every guide page that posts a reader's rating and comment to the guide's Worker (#245), which keeps them in D1.

import { commentEvent, endpoint, ratingEvent } from "./worker/index.ts";

/**
 * An inline script for Blume's `script()` adapter. Blume fires every event it tracks as a
 * `blume:track` CustomEvent on `window`, with `{ event, props }` in `detail`. This one posts only a
 * rating (`feedback`) and a comment (`feedback_comment`) to `/api/feedback`. Search, the assistant
 * and narration fire events too, and a search event holds what the reader typed, so those stay on
 * the page. `sendBeacon` still delivers when the reader leaves the page at once, and its plain-text
 * body needs no preflight.
 */
export const feedbackScript = `window.addEventListener("blume:track", (e) => {
  const { event, props } = e.detail || {};
  if (event !== ${JSON.stringify(ratingEvent)} && event !== ${JSON.stringify(commentEvent)}) return;
  navigator.sendBeacon(${JSON.stringify(endpoint)}, JSON.stringify({ event, props }));
});`;
