import { describe, expect, it } from "vitest";

import {
  parseMessageContent,
  safeUrlTransform,
} from "../components/chat-messages";

describe("chat message URL safety", () => {
  it("allows same-origin paths, fragments, and supported external protocols", () => {
    expect(safeUrlTransform("/projects#project-cortex")).toBe(
      "/projects#project-cortex",
    );
    expect(safeUrlTransform("#section")).toBe("#section");
    expect(safeUrlTransform("https://abdulachik.dev")).toBe(
      "https://abdulachik.dev",
    );
    expect(safeUrlTransform("mailto:hello@abdulachik.dev")).toBe(
      "mailto:hello@abdulachik.dev",
    );
  });

  it("rejects protocol-relative, script, and malformed URLs", () => {
    expect(safeUrlTransform("//evil.example")).toBeNull();
    expect(safeUrlTransform("/\\evil.example")).toBeNull();
    expect(safeUrlTransform("javascript:alert(1)")).toBeNull();
    expect(safeUrlTransform("not a url")).toBeNull();
  });

  it("only turns safe internal navigation tokens into links", () => {
    expect(
      parseMessageContent(
        "See [NAVIGATE:/projects#project-cortex] and [NAVIGATE://evil.example]",
        "Page",
      ),
    ).toEqual([
      { type: "text", content: "See " },
      { type: "link", path: "/projects#project-cortex", label: "Page" },
      { type: "text", content: " and [NAVIGATE://evil.example]" },
    ]);
  });
});
