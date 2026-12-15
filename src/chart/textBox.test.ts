import { describe, expect, it } from "vitest";
import { hitTextBox, layoutTextBox, POINTER_OFFSET, TEXT_MAX_LINES, TEXT_MAX_WIDTH, TEXT_PAD_X, TEXT_PAD_Y, wrapText } from "./textBox";

/** Every letter 10 px wide: easy sums. */
const measure = (s: string) => s.length * 10;

describe("note box layout", () => {
  it("keeps the user's line breaks, empty lines included", () => {
    expect(wrapText("a\n\nb", 100, measure)).toEqual(["a", "", "b"]);
  });

  it("wraps between words and drops the space at the wrap", () => {
    // 100 px = 10 letters per line.
    expect(wrapText("aaaa bbbb cccc", 100, measure)).toEqual(["aaaa bbbb", "cccc"]);
  });

  it("breaks a word longer than a line between letters", () => {
    expect(wrapText("abcdefghijklmnop", 50, measure)).toEqual(["abcde", "fghij", "klmno", "p"]);
  });

  it("without the arrow, the box's top-left corner is the pinned spot", () => {
    const b = layoutTextBox("hello", "medium", false, { x: 100, y: 200 }, measure);
    expect([b.x, b.y, b.w]).toEqual([100, 200, 50 + TEXT_PAD_X * 2]);
    expect(b.h).toBe(b.lineHeightPx + TEXT_PAD_Y * 2);
  });

  it("with the arrow, the box floats up and right of the spot", () => {
    const b = layoutTextBox("hello", "medium", true, { x: 100, y: 200 }, measure);
    expect(b.x).toBe(100 + POINTER_OFFSET);
    expect(b.y + b.h).toBe(200 - POINTER_OFFSET);
  });

  it("never gets wider than the size's limit; bigger sizes use a bigger font", () => {
    const b = layoutTextBox("word ".repeat(200), "small", false, { x: 0, y: 0 }, measure);
    expect(b.w).toBeLessThanOrEqual(TEXT_MAX_WIDTH.small + TEXT_PAD_X * 2);
    const sizes = (["small", "medium", "large"] as const).map((s) => layoutTextBox("x", s, false, { x: 0, y: 0 }, measure).fontPx);
    expect(sizes[0] < sizes[1] && sizes[1] < sizes[2]).toBe(true);
  });

  it("shows at most TEXT_MAX_LINES lines, the last ending in …", () => {
    const b = layoutTextBox(Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n"), "medium", false, { x: 0, y: 0 }, measure);
    expect(b.lines).toHaveLength(TEXT_MAX_LINES);
    expect(b.lines[TEXT_MAX_LINES - 1]).toBe(`line ${TEXT_MAX_LINES - 1} …`);
  });

  it("an empty note still has a box to click", () => {
    const b = layoutTextBox("", "medium", false, { x: 0, y: 0 }, measure);
    expect(b.w).toBeGreaterThan(50);
    expect(b.lines).toEqual([""]);
  });

  it("hit-test: inside or near the box, or on the arrow's tip; not elsewhere", () => {
    const plain = layoutTextBox("hello", "medium", false, { x: 100, y: 200 }, measure);
    expect(hitTextBox(plain, 110, 205, 2)).toBe(true);
    expect(hitTextBox(plain, 99, 199, 2)).toBe(true);
    expect(hitTextBox(plain, 90, 205, 2)).toBe(false);
    expect(hitTextBox(plain, 110, 200 + plain.h + 10, 2)).toBe(false);
    const arrow = layoutTextBox("hello", "medium", true, { x: 100, y: 200 }, measure);
    expect(hitTextBox(arrow, 101, 201, 4)).toBe(true);
    expect(hitTextBox(arrow, 110, 205, 4)).toBe(false);
  });
});

describe("note box near the right edge", () => {
  it("goes on the left of the pinned spot when it would not fit on the right", () => {
    const b = layoutTextBox("hello", "medium", false, { x: 950, y: 100 }, measure, 1000);
    expect(b.flipped).toBe(true);
    expect(b.x + b.w).toBe(950);
    const a = layoutTextBox("hello", "medium", true, { x: 950, y: 100 }, measure, 1000);
    expect(a.x + a.w).toBe(950 - POINTER_OFFSET);
  });

  it("stays on the right when it fits, or when the left has no room either", () => {
    expect(layoutTextBox("hello", "medium", false, { x: 100, y: 100 }, measure, 1000).flipped).toBe(false);
    expect(layoutTextBox("hello", "medium", false, { x: 20, y: 100 }, measure, 60).flipped).toBe(false);
  });
});
