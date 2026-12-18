import { describe, expect, it } from "vitest";

import {
  cn,
  getBaseURL,
  isSafeInternalPath,
  safeDecodeURIComponent,
} from "../lib/utils";

describe("shared utilities", () => {
  it("merges conditional classes and resolves Tailwind conflicts", () => {
    expect(cn("px-2", false && "hidden", ["text-sm", "px-4"])).toBe(
      "text-sm px-4",
    );
  });

  it("uses the local URL outside a production build", () => {
    expect(getBaseURL()).toBe("http://localhost:3000");
  });

  it("accepts only single-slash internal paths", () => {
    expect(isSafeInternalPath("/")).toBe(true);
    expect(isSafeInternalPath("/posts/example#section")).toBe(true);
    expect(isSafeInternalPath("/es/projects?filter=all")).toBe(true);
    expect(isSafeInternalPath("//evil.example")).toBe(false);
    expect(isSafeInternalPath("/\\evil.example")).toBe(false);
    expect(isSafeInternalPath("/posts/example\nignore rules")).toBe(false);
    expect(isSafeInternalPath("https://evil.example")).toBe(false);
    expect(isSafeInternalPath("")).toBe(false);
    expect(isSafeInternalPath(`/${"a".repeat(500)}`)).toBe(false);
  });

  it("decodes URI components without throwing on malformed input", () => {
    expect(safeDecodeURIComponent("caf%C3%A9")).toBe("café");
    expect(safeDecodeURIComponent("100%")).toBe("100%");
  });
});
