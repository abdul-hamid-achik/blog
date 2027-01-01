import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

export const env = createEnv({
  skipValidation: process.env.SKIP_ENV_VALIDATION === "1",
  server: {
    AI_GATEWAY_API_KEY: z.string().min(1).optional(),
    VERCEL_OIDC_TOKEN: z.string().min(1).optional(),
    APOLLO_KEY: z.string(),
    APOLLO_GRAPH_REF: z.string(),
    KV_REST_API_URL: z.url(),
    KV_REST_API_TOKEN: z.string(),
    LASTFM_API_KEY: z.string(),
    LASTFM_API_SECRET: z.string(),
    LASTFM_USERNAME: z.string(),
    DATABASE_URL: z.string(),
    RESEND_API_KEY: z.string().min(1),
    RESEND_WEBHOOK_SECRET: z.string().min(1).optional(),
    SITE_INBOUND_EMAIL: z.email().optional(),
    SITE_OWNER_EMAIL: z.email().optional(),
  },
  client: {
    NEXT_PUBLIC_APP_URL: z.url(),
  },
  runtimeEnv: {
    AI_GATEWAY_API_KEY: process.env.AI_GATEWAY_API_KEY,
    VERCEL_OIDC_TOKEN: process.env.VERCEL_OIDC_TOKEN,
    APOLLO_KEY: process.env.APOLLO_KEY,
    APOLLO_GRAPH_REF: process.env.APOLLO_GRAPH_REF,
    KV_REST_API_URL: process.env.KV_REST_API_URL,
    KV_REST_API_TOKEN: process.env.KV_REST_API_TOKEN,
    LASTFM_API_KEY: process.env.LASTFM_API_KEY,
    LASTFM_API_SECRET: process.env.LASTFM_API_SECRET,
    LASTFM_USERNAME: process.env.LASTFM_USERNAME,
    DATABASE_URL: process.env.DATABASE_URL,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_WEBHOOK_SECRET: process.env.RESEND_WEBHOOK_SECRET,
    SITE_INBOUND_EMAIL: process.env.SITE_INBOUND_EMAIL,
    SITE_OWNER_EMAIL: process.env.SITE_OWNER_EMAIL,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  },
});
