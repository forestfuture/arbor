// The form an encrypted cell holds (#651), which rows already written depend on: pinned, so a change that couldn't read them fails here, and any text is read back from it. No database: the cipher alone.
import * as fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";
import { decryptText, encryptText } from "../../packages/arbor/src/encryption-cipher.ts";
import { SLOW_RUNS } from "../support/properties.ts";

const key = { secret: "an-encryption-key-of-at-least-32-bytes", context: null };
const otherKey = { secret: "a-newer-encryption-key-of-32-bytes-or-more", context: null };
const keyInContext = { ...key, context: "users.email" };
const modes = fc.constantFrom("random" as const, "deterministic" as const);
const text = fc.oneof(fc.string({ unit: "grapheme" }), fc.string({ unit: "binary" }));

describe("a cell's ciphertext", () => {
  // Both made from the form's description with node:crypto, apart from Arbor's own code.
  const deterministic = "arbor1d.nFak0q5EG89eaK6yLxP8GYwqPC6e3_OOM6PtRpuH54lBoDyrz-7-NGh261M";
  const random = "arbor1r.AAECAwQFBgcICQoLgzDBUJV9d1QAuVhktseVaFbSIQOB0KHZPZk2lKQyLSU";

  test("keeps the form earlier rows hold", () => {
    expect(encryptText("jane@example.com", key, "deterministic")).toBe(deterministic);
    expect(decryptText(deterministic, [key])).toBe("jane@example.com");
    expect(decryptText(random, [key])).toBe("jane@example.com");
  });

  test("keeps the form earlier rows hold in a context, whose keys are its own", () => {
    const cells = [
      "arbor1d.jGjsFMszUPvEeAvrRBTHGvfGRzWPen02SCFRaJe7Lzx7ASf6BMPLj5dKWSA",
      "arbor1r.AAECAwQFBgcICQoLbTe8eTkDPIfv0BdEsg_gvPVuavpBoGPaS8zYjMqHwXs",
    ] as const;

    expect(encryptText("jane@example.com", keyInContext, "deterministic")).toBe(cells[0]);
    for (const cell of cells) {
      expect(decryptText(cell, [keyInContext])).toBe("jane@example.com");
      expect(decryptText(cell, [key, { ...key, context: "users.ssn" }])).toBeUndefined();
    }
  });

  test("gives back any text, under whichever key encrypted it", async () => {
    await fc.assert(
      fc.property(text, modes, (plain, mode) => {
        const cell = encryptText(plain, key, mode);

        expect(decryptText(cell, [otherKey, key])).toBe(plain);
        expect(decryptText(cell, [otherKey])).toBeUndefined();
      }),
      SLOW_RUNS,
    );
  });

  test("replaces half a character, which UTF-8 can't hold", () => {
    expect(decryptText(encryptText("a\ud83db", key, "random"), [key])).toBe("a\ufffdb");
  });

  test("gives nothing once any character of it changes", async () => {
    await fc.assert(
      fc.property(text, modes, fc.nat(), fc.stringMatching(/^[\w-]$/), (plain, mode, at, to) => {
        const cell = encryptText(plain, key, mode);
        const index = at % cell.length;
        fc.pre(cell[index] !== to);

        const changed = `${cell.slice(0, index)}${to}${cell.slice(index + 1)}`;

        expect(decryptText(changed, [key])).toBeUndefined();
      }),
      SLOW_RUNS,
    );
  });

  test("gives nothing for another spelling of the same bytes", () => {
    const cell = encryptText("", key, "deterministic");
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const others = alphabet.split("").filter((character) => character !== cell.at(-1));
    const spellings = [...others.map((last) => cell.slice(0, -1) + last), `${cell}=`, `${cell}\n`];

    expect(spellings.filter((each) => decryptText(each, [key]) !== undefined)).toEqual([]);
  });

  test("differs each time when it's random, and never when it's deterministic", () => {
    const twice = (mode: "random" | "deterministic") =>
      new Set([encryptText("Jane", key, mode), encryptText("Jane", key, mode)]).size;

    expect(twice("random")).toBe(2);
    expect(twice("deterministic")).toBe(1);
  });
});
