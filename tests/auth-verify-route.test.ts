import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  verifyToken: vi.fn(),
  createUser: vi.fn(),
  setAuthCookie: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  verifyToken: mocks.verifyToken,
  createUser: mocks.createUser,
  setAuthCookie: mocks.setAuthCookie,
}));
vi.mock("@/lib/utils", () => ({
  getBaseURL: () => "https://www.abdulachik.dev",
  isProduction: false,
}));

import { GET, POST } from "../app/api/auth/verify/route";

describe("magic link verification route", () => {
  beforeEach(() => {
    mocks.verifyToken.mockReset();
    mocks.createUser.mockReset();
    mocks.setAuthCookie.mockReset();
  });

  it("renders a confirmation page without consuming the token on GET", async () => {
    const token = 'token-"><script>';
    const response = await GET(
      new NextRequest(
        `http://localhost/api/auth/verify?token=${encodeURIComponent(token)}&locale=es`,
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await response.text();
    expect(html).toContain('method="post" action="/api/auth/verify"');
    expect(html).toContain("Verificar correo y continuar");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(mocks.verifyToken).not.toHaveBeenCalled();
  });

  it("redirects GET requests without a token to the localized error state", async () => {
    const response = await GET(
      new NextRequest("http://localhost/api/auth/verify?locale=ru"),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://www.abdulachik.dev/ru?error=invalid-token",
    );
    expect(mocks.verifyToken).not.toHaveBeenCalled();
  });

  it("verifies the token and sets the auth cookie on POST", async () => {
    mocks.verifyToken.mockResolvedValueOnce("reader@example.com");
    mocks.createUser.mockResolvedValueOnce("user-1");
    const request = new NextRequest("http://localhost/api/auth/verify", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: "valid-token", locale: "en" }),
    });

    const response = await POST(request);

    expect(mocks.verifyToken).toHaveBeenCalledWith("valid-token");
    expect(mocks.createUser).toHaveBeenCalledWith("reader@example.com");
    expect(mocks.setAuthCookie).toHaveBeenCalledWith("user-1");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://www.abdulachik.dev/?verified=true",
    );
  });

  it("rejects missing or invalid tokens without creating a user", async () => {
    const missingResponse = await POST(
      new NextRequest("http://localhost/api/auth/verify", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ locale: "es" }),
      }),
    );
    expect(missingResponse.headers.get("location")).toBe(
      "https://www.abdulachik.dev/es?error=invalid-token",
    );
    expect(mocks.verifyToken).not.toHaveBeenCalled();

    mocks.verifyToken.mockResolvedValueOnce(null);
    const invalidResponse = await POST(
      new NextRequest("http://localhost/api/auth/verify", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: "expired-token", locale: "ru" }),
      }),
    );
    expect(invalidResponse.headers.get("location")).toBe(
      "https://www.abdulachik.dev/ru?error=invalid-token",
    );
    expect(mocks.createUser).not.toHaveBeenCalled();
    expect(mocks.setAuthCookie).not.toHaveBeenCalled();
  });
});
