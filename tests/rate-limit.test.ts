import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  instances: [] as Array<{
    prefix: string;
    policy: { count: number; duration: string };
    limit: ReturnType<typeof vi.fn>;
  }>,
  redis: {
    get: vi.fn(),
    incr: vi.fn(),
    expire: vi.fn(),
    set: vi.fn(),
    del: vi.fn(),
  },
  slidingWindow: vi.fn((count: number, duration: string) => ({
    count,
    duration,
  })),
}));

vi.mock("@upstash/ratelimit", () => {
  class RatelimitMock {
    static slidingWindow = mocks.slidingWindow;
    prefix: string;
    limit = vi.fn();

    policy: { count: number; duration: string };

    constructor(options: {
      prefix: string;
      limiter: { count: number; duration: string };
    }) {
      this.prefix = options.prefix;
      this.policy = options.limiter;
      mocks.instances.push(this);
    }
  }

  return { Ratelimit: RatelimitMock };
});
vi.mock("@/env.mjs", () => ({
  env: {
    KV_REST_API_URL: "https://redis.example",
    KV_REST_API_TOKEN: "redis-token",
  },
}));
vi.mock("@upstash/redis", () => ({
  Redis: class RedisMock {
    get = mocks.redis.get;
    incr = mocks.redis.incr;
    expire = mocks.redis.expire;
    set = mocks.redis.set;
    del = mocks.redis.del;
  },
}));

import {
  checkAnonymousMessageRateLimit,
  checkAnswerRateLimit,
  checkContactRateLimit,
  checkIpRateLimit,
  checkMagicLinkIpRateLimit,
  checkMagicLinkRateLimit,
  checkRateLimit,
  checkSearchRateLimit,
  isIpBlocked,
  isUserBlocked,
  recordAbuseStrike,
} from "../lib/rate-limit";

function limiter(prefix: string) {
  const instance = mocks.instances.find(
    (candidate) => candidate.prefix === prefix,
  );
  if (!instance) throw new Error(`Missing limiter ${prefix}`);
  return instance.limit;
}

describe("rate limiting and abuse escalation", () => {
  beforeEach(() => {
    for (const instance of mocks.instances) {
      instance.limit.mockResolvedValue({
        success: true,
        remaining: 10,
        reset: 123,
      });
    }
  });

  it("constructs dedicated limiters with the intended policies", () => {
    expect(
      mocks.instances.map(({ prefix, policy }) => [prefix, policy]),
    ).toEqual([
      ["ratelimit:site", { count: 25, duration: "10 s" }],
      ["ratelimit:chat", { count: 60, duration: "1 m" }],
      ["ratelimit:stream", { count: 30, duration: "1 m" }],
      ["ratelimit:chat-ip", { count: 40, duration: "1 m" }],
      ["ratelimit:contact", { count: 3, duration: "24 h" }],
      ["ratelimit:anonymous-messages", { count: 5, duration: "24 h" }],
      ["ratelimit:magic-link-email", { count: 3, duration: "1 h" }],
      ["ratelimit:magic-link-ip", { count: 10, duration: "1 h" }],
      ["ratelimit:answer", { count: 10, duration: "1 m" }],
      ["ratelimit:search", { count: 30, duration: "1 m" }],
      ["ratelimit:daily-messages", { count: 100, duration: "24 h" }],
    ]);
  });

  it.each([
    ["site", "ratelimit:site"],
    ["chat", "ratelimit:chat"],
    ["stream", "ratelimit:stream"],
  ] as const)("routes %s checks to its own limiter", async (type, prefix) => {
    await expect(checkRateLimit("user-1", type)).resolves.toEqual({
      allowed: true,
      warning: false,
      remaining: 10,
      reset: 123,
    });
    expect(limiter(prefix)).toHaveBeenCalledWith("user-1");
  });

  it.each(["chat", "stream"] as const)(
    "denies %s once the shared daily budget is spent",
    async (type) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      limiter("ratelimit:daily-messages").mockResolvedValueOnce({
        success: false,
        remaining: 0,
        reset: 789,
      });

      await expect(checkRateLimit("user-1", type)).resolves.toMatchObject({
        allowed: false,
        reset: 789,
      });
    },
  );

  it("denies paid calls but not page views when Redis times out", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const timeout = {
      success: true,
      reason: "timeout",
      remaining: 0,
      reset: 0,
    };
    for (const prefix of ["stream", "anonymous-messages", "site"]) {
      limiter(`ratelimit:${prefix}`).mockResolvedValueOnce(timeout);
    }

    await expect(checkRateLimit("user-1", "stream")).resolves.toMatchObject({
      allowed: false,
    });
    await expect(
      checkAnonymousMessageRateLimit("10.0.0.1"),
    ).resolves.toMatchObject({ allowed: false });
    await expect(checkRateLimit("user-1", "site")).resolves.toMatchObject({
      allowed: true,
    });
  });

  it("defaults to chat and warns for a development rejection", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    limiter("ratelimit:chat").mockResolvedValueOnce({
      success: false,
      remaining: 0,
      reset: 456,
    });

    await expect(checkRateLimit("user-2")).resolves.toEqual({
      allowed: false,
      warning: true,
      remaining: 0,
      reset: 456,
    });
    expect(warning).toHaveBeenCalledWith(
      "⚠️ DEV MODE: chat rate limit exceeded for user-2.",
    );
  });

  it("applies the IP limiter and exposes its remaining count", async () => {
    limiter("ratelimit:chat-ip").mockResolvedValueOnce({
      success: false,
      remaining: 2,
    });
    await expect(checkIpRateLimit("127.0.0.1")).resolves.toEqual({
      allowed: false,
      remaining: 2,
    });
  });

  it("applies a separate daily budget to real concierge emails", async () => {
    limiter("ratelimit:contact").mockResolvedValueOnce({
      success: false,
      remaining: 0,
      reset: 789,
    });

    await expect(checkContactRateLimit("verified-user")).resolves.toEqual({
      allowed: false,
      remaining: 0,
      reset: 789,
    });
    expect(limiter("ratelimit:contact")).toHaveBeenCalledWith("verified-user");
  });

  it("applies the dedicated anonymous, magic-link, answer, and search budgets", async () => {
    limiter("ratelimit:anonymous-messages").mockResolvedValueOnce({
      success: false,
      remaining: 0,
    });
    limiter("ratelimit:magic-link-email").mockResolvedValueOnce({
      success: false,
      remaining: 0,
    });
    limiter("ratelimit:magic-link-ip").mockResolvedValueOnce({
      success: true,
      remaining: 9,
    });
    limiter("ratelimit:answer").mockResolvedValueOnce({
      success: false,
      remaining: 0,
    });
    limiter("ratelimit:search").mockResolvedValueOnce({
      success: true,
      remaining: 29,
    });

    await expect(checkAnonymousMessageRateLimit("10.0.0.1")).resolves.toEqual({
      allowed: false,
      remaining: 0,
    });
    await expect(checkMagicLinkRateLimit("email-hash")).resolves.toEqual({
      allowed: false,
      remaining: 0,
    });
    await expect(checkMagicLinkIpRateLimit("10.0.0.1")).resolves.toEqual({
      allowed: true,
      remaining: 9,
    });
    await expect(checkAnswerRateLimit("10.0.0.1")).resolves.toEqual({
      allowed: false,
      remaining: 0,
    });
    await expect(checkSearchRateLimit("10.0.0.1")).resolves.toEqual({
      allowed: true,
      remaining: 29,
    });
    expect(limiter("ratelimit:anonymous-messages")).toHaveBeenCalledWith(
      "10.0.0.1",
    );
    expect(limiter("ratelimit:magic-link-email")).toHaveBeenCalledWith(
      "email-hash",
    );
    expect(limiter("ratelimit:magic-link-ip")).toHaveBeenCalledWith("10.0.0.1");
    expect(limiter("ratelimit:answer")).toHaveBeenCalledWith("10.0.0.1");
    expect(limiter("ratelimit:search")).toHaveBeenCalledWith("10.0.0.1");
  });

  it("checks user and IP block keys", async () => {
    mocks.redis.get
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(undefined);

    await expect(isUserBlocked("user-1")).resolves.toBe(true);
    await expect(isUserBlocked("user-2")).resolves.toBe(false);
    await expect(isIpBlocked("10.0.0.1")).resolves.toBe(true);
    await expect(isIpBlocked("10.0.0.2")).resolves.toBe(false);
    expect(mocks.redis.get).toHaveBeenNthCalledWith(1, "blocked:user-1");
    expect(mocks.redis.get).toHaveBeenNthCalledWith(3, "blocked:ip:10.0.0.1");
  });

  it("sets the strike-window TTL only for the first violation", async () => {
    mocks.redis.incr.mockResolvedValueOnce(1).mockResolvedValueOnce(2);

    await expect(recordAbuseStrike("10.0.0.1")).resolves.toBe(false);
    await expect(recordAbuseStrike("10.0.0.1")).resolves.toBe(false);
    expect(mocks.redis.expire).toHaveBeenCalledTimes(1);
    expect(mocks.redis.expire).toHaveBeenCalledWith(
      "abuse:strikes:10.0.0.1",
      600,
    );
    expect(mocks.redis.set).not.toHaveBeenCalled();
  });

  it("temporarily blocks and resets an IP at the abuse threshold", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.redis.incr.mockResolvedValueOnce(5);

    await expect(recordAbuseStrike("10.0.0.9")).resolves.toBe(true);
    expect(mocks.redis.set).toHaveBeenCalledWith("blocked:ip:10.0.0.9", "1", {
      ex: 3600,
    });
    expect(mocks.redis.del).toHaveBeenCalledWith("abuse:strikes:10.0.0.9");
    expect(warning).toHaveBeenCalled();
  });

  it("fails safely when abuse persistence is unavailable", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.redis.incr.mockRejectedValueOnce(new Error("KV unavailable"));

    await expect(recordAbuseStrike("10.0.0.8")).resolves.toBe(false);
    expect(error).toHaveBeenCalledWith(
      "Error recording abuse strike:",
      expect.any(Error),
    );
  });
});
