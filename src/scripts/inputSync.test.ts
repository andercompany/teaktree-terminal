import { describe, expect, it } from "vitest";
import { findInputDefault, setInputDefault } from "./inputSync";
import { TEMPLATES } from "./templates";

const ema = TEMPLATES.find((t) => t.id === "ema")!.source;

describe("settings field → the default in the code", () => {
  it("finds the default of each input kind", () => {
    const src = `const a = input.number("len", 20, { min: 1 });
const b = input.bool('show', true);
const c = input.choice("src", "close", ["open", "close"]);
const d = input.color("color", "blue");`;
    expect(findInputDefault(src, "len")?.text).toBe("20");
    expect(findInputDefault(src, "show")?.text).toBe("true");
    expect(findInputDefault(src, "src")?.text).toBe('"close"');
    expect(findInputDefault(src, "color")?.text).toBe('"blue"');
  });

  it("rewrites only the default, and says where, so the editor can highlight it", () => {
    const r = setInputDefault(ema, "length", 50)!;
    expect(r.source).toBe(ema.replace('input.number("length", 20,', 'input.number("length", 50,'));
    expect(r.source.slice(r.from, r.to)).toBe("50");
  });

  it("keeps the quote style and escapes text", () => {
    const r = setInputDefault(`input.color('c', 'blue')`, "c", "red")!;
    expect(r.source).toBe(`input.color('c', 'red')`);
    expect(setInputDefault(`input.choice("s", "a", ["a"])`, "s", 'say "hi"')!.source).toBe(`input.choice("s", "say \\"hi\\"", ["a"])`);
  });

  it("handles spaces, decimals and negative numbers", () => {
    expect(setInputDefault(`input . number ( "x" ,  -1.5e2 )`, "x", 0.25)!.source).toBe(`input . number ( "x" ,  0.25 )`);
    expect(setInputDefault(`input.bool("on", false)`, "on", true)!.source).toBe(`input.bool("on", true)`);
  });

  it("gives up (null) when the default is not a plain value, or the input is not in the code", () => {
    expect(setInputDefault(`input.number("len", base * 2)`, "len", 5)).toBeNull();
    expect(setInputDefault(ema, "nope", 5)).toBeNull();
    // Another input whose id starts the same is not touched.
    expect(setInputDefault(`input.number("lengthy", 1); input.number("length", 2)`, "length", 3)!.source).toBe(
      `input.number("lengthy", 1); input.number("length", 3)`,
    );
  });

  it("skips inputs that are only in comments", () => {
    const src = `// input.number("len", 1)\ninput.number("len", 2)`;
    expect(setInputDefault(src, "len", 9)!.source).toBe(`// input.number("len", 1)\ninput.number("len", 9)`);
  });

  it("no change when the value is already the default", () => {
    expect(setInputDefault(ema, "length", 20)).toBeNull();
  });
});
