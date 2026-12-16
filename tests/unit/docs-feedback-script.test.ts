import { runInNewContext } from "node:vm";
import { describe, expect, test } from "vite-plus/test";
import { feedbackScript } from "../../site/feedback-script.ts";

// The guide's pages run this script, which posts each rating and comment a reader gives to the
// guide's Worker (#245). Blume fires every event it tracks as `blume:track` on `window`.

/** A page running the script: what it posts, and a way to fire Blume's events on it. */
function page() {
  const window = new EventTarget();
  const beacons: [string, string][] = [];
  const navigator = {
    sendBeacon(url: string, body: string) {
      beacons.push([url, body]);
      return true;
    },
  };
  runInNewContext(feedbackScript, { window, navigator });
  const track = (event: string, props: Record<string, unknown>) =>
    window.dispatchEvent(new CustomEvent("blume:track", { detail: { event, props } }));
  return { beacons, track };
}

const modelsPage = { helpful: "yes", path: "/models", title: "Models" };

describe("the guide's feedback script", () => {
  test("posts a reader's rating to /api/feedback", () => {
    const { beacons, track } = page();

    track("feedback", modelsPage);

    expect(beacons).toEqual([
      ["/api/feedback", JSON.stringify({ event: "feedback", props: modelsPage })],
    ]);
  });

  test("posts a reader's comment to /api/feedback", () => {
    const { beacons, track } = page();
    const props = { ...modelsPage, comment: "Show joins." };

    track("feedback_comment", props);

    expect(beacons).toEqual([
      ["/api/feedback", JSON.stringify({ event: "feedback_comment", props })],
    ]);
  });

  test.each([
    ["search", { query: "where" }],
    ["search_select", { query: "where", path: "/querying" }],
    ["ask", { length: 12 }],
    ["narration_play", { path: "/models" }],
  ])("sends nothing for Blume's %s event", (event, props) => {
    const { beacons, track } = page();

    track(event, props);

    expect(beacons).toEqual([]);
  });
});
