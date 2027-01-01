import { env } from "@/env.mjs";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { isProduction } from "@/lib/utils";
import {
  ABUSE_THRESHOLD,
  ABUSE_WINDOW_SECONDS,
  DAILY_MESSAGE_LIMIT,
  FREE_MESSAGE_LIMIT,
  TEMP_BLOCK_SECONDS,
} from "@/lib/constants";

const redis = new Redis({
  url: env.KV_REST_API_URL,
  token: env.KV_REST_API_TOKEN,
});

// Site-wide rate limiter (for middleware)
const siteRateLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(25, "10 s"),
  prefix: "ratelimit:site",
});

// Chat rate limiter (for chat API)
const chatRateLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(60, "1 m"),
  prefix: "ratelimit:chat",
});

// Streaming chat rate limiter (stricter limits for streaming)
const streamRateLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(30, "1 m"), // Stricter for streaming
  prefix: "ratelimit:stream",
});

// IP-based chat rate limiter -- prevents session-rotation abuse
const ipChatRateLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(40, "1 m"),
  prefix: "ratelimit:chat-ip",
});

// Verified visitors may ask the concierge to send a real email. Keep this
// external side effect on a much smaller, dedicated budget than chat turns.
const contactRateLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(3, "24 h"),
  prefix: "ratelimit:contact",
});

// Anonymous free-message budget keyed by IP so rotating session UUIDs cannot
// reset the free-message allowance.
const anonymousMessageRateLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(FREE_MESSAGE_LIMIT, "24 h"),
  prefix: "ratelimit:anonymous-messages",
});

// Magic-link email delivery is bounded per address and per IP to prevent
// email bombing and token flooding.
const magicLinkEmailRateLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(3, "1 h"),
  prefix: "ratelimit:magic-link-email",
});

const magicLinkIpRateLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(10, "1 h"),
  prefix: "ratelimit:magic-link-ip",
});

// Paid embedding/LLM GraphQL queries get dedicated per-IP budgets.
const answerRateLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(10, "1 m"),
  prefix: "ratelimit:answer",
});

const searchRateLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(30, "1 m"),
  prefix: "ratelimit:search",
});

// Shared by every paid chat path, so an account cannot spend all day at the
// per-minute rate.
const dailyMessageRateLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(DAILY_MESSAGE_LIMIT, "24 h"),
  prefix: "ratelimit:daily-messages",
});

/**
 * Upstash reports success when Redis does not answer in time. Limits that
 * protect paid calls or outgoing email must deny in that case.
 */
async function limitOrDeny(limiter: Ratelimit, key: string) {
  const result = await limiter.limit(key);
  return result.reason === "timeout" ? { ...result, success: false } : result;
}

export async function checkRateLimit(
  userId: string,
  type: "site" | "chat" | "stream" = "chat",
) {
  const limiter =
    type === "site"
      ? siteRateLimiter
      : type === "stream"
        ? streamRateLimiter
        : chatRateLimiter;
  let result =
    type === "site"
      ? await limiter.limit(userId)
      : await limitOrDeny(limiter, userId);

  if (type !== "site" && result.success) {
    const daily = await limitOrDeny(dailyMessageRateLimiter, userId);
    if (!daily.success) result = daily;
  }

  if (!result.success && !isProduction) {
    console.warn(`⚠️ DEV MODE: ${type} rate limit exceeded for ${userId}.`);
  }

  return {
    allowed: result.success,
    warning: !result.success && !isProduction,
    remaining: result.remaining,
    reset: result.reset,
  };
}

export async function checkIpRateLimit(ip: string) {
  const result = await limitOrDeny(ipChatRateLimiter, ip);
  return { allowed: result.success, remaining: result.remaining };
}

export async function checkContactRateLimit(userId: string) {
  const result = await limitOrDeny(contactRateLimiter, userId);
  return {
    allowed: result.success,
    remaining: result.remaining,
    reset: result.reset,
  };
}

export async function checkAnonymousMessageRateLimit(ip: string) {
  const result = await limitOrDeny(anonymousMessageRateLimiter, ip);
  return { allowed: result.success, remaining: result.remaining };
}

export async function checkMagicLinkRateLimit(emailHash: string) {
  const result = await limitOrDeny(magicLinkEmailRateLimiter, emailHash);
  return { allowed: result.success, remaining: result.remaining };
}

export async function checkMagicLinkIpRateLimit(ip: string) {
  const result = await limitOrDeny(magicLinkIpRateLimiter, ip);
  return { allowed: result.success, remaining: result.remaining };
}

export async function checkAnswerRateLimit(ip: string) {
  const result = await limitOrDeny(answerRateLimiter, ip);
  return { allowed: result.success, remaining: result.remaining };
}

export async function checkSearchRateLimit(ip: string) {
  const result = await limitOrDeny(searchRateLimiter, ip);
  return { allowed: result.success, remaining: result.remaining };
}

export async function isUserBlocked(userId: string): Promise<boolean> {
  const blocked = await redis.get<string>(`blocked:${userId}`);
  return !!blocked;
}

export async function isIpBlocked(ip: string): Promise<boolean> {
  const blocked = await redis.get<string>(`blocked:ip:${ip}`);
  return !!blocked;
}

// ---------------------------------------------------------------------------
// Abuse escalation
// ---------------------------------------------------------------------------
// Track moderation violations per IP. After ABUSE_THRESHOLD violations within
// the TTL window the IP is temporarily blocked for TEMP_BLOCK_SECONDS.

/**
 * Record a moderation violation for an IP and auto-block if threshold is exceeded.
 * Returns true if the IP was just blocked as a result.
 */
export async function recordAbuseStrike(ip: string): Promise<boolean> {
  try {
    const key = `abuse:strikes:${ip}`;
    const strikes = await redis.incr(key);

    // Set TTL on first strike
    if (strikes === 1) {
      await redis.expire(key, ABUSE_WINDOW_SECONDS);
    }

    if (strikes >= ABUSE_THRESHOLD) {
      // Temp-block the IP
      await redis.set(`blocked:ip:${ip}`, "1", { ex: TEMP_BLOCK_SECONDS });
      await redis.del(key); // reset counter
      if (!isProduction) {
        console.warn(`🚫 IP ${ip} auto-blocked after ${strikes} abuse strikes`);
      }
      return true;
    }

    return false;
  } catch (error) {
    console.error("Error recording abuse strike:", error);
    return false;
  }
}
