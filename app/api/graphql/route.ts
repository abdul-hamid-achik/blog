import { ApolloServer, HeaderMap } from "@apollo/server";
import {
  ApolloServerPluginInlineTraceDisabled,
  ApolloServerPluginUsageReportingDisabled,
} from "@apollo/server/plugin/disabled";
import {
  ApolloServerPluginLandingPageLocalDefault,
  ApolloServerPluginLandingPageProductionDefault,
} from "@apollo/server/plugin/landingPage/default";

import { env } from "@/env.mjs";
import { buildSubgraphSchema, type GraphQLResolverMap } from "@apollo/subgraph";
import { Redis } from "@upstash/redis";
import status from "http-status";
import { NextRequest } from "next/server";
import type { Context } from "./context";
import resolvers from "./resolvers";
import typeDefs from "./typeDefs";
import { isProduction } from "@/lib/utils";
import { getAuthenticatedUser } from "@/lib/auth";

const schema = buildSubgraphSchema([
  { typeDefs, resolvers: resolvers as GraphQLResolverMap<unknown> },
]);

const MAX_BATCH_SIZE = 5;
const shouldUseRedisCache = isProduction && process.env.VERCEL === "1";

class RedisApolloCache {
  constructor(private readonly redis: Redis) {}

  async get(key: string): Promise<string | undefined> {
    const value = await this.redis.get<string>(key);
    return value ?? undefined;
  }

  async set(
    key: string,
    value: string,
    options?: { ttl?: number },
  ): Promise<void> {
    if (options?.ttl) {
      await this.redis.set(key, value, { ex: options.ttl });
      return;
    }

    await this.redis.set(key, value);
  }

  async delete(key: string): Promise<boolean> {
    return (await this.redis.del(key)) > 0;
  }
}

let cache: RedisApolloCache | undefined;
let serverPromise: Promise<ApolloServer<Context>> | undefined;

function getCache() {
  if (!shouldUseRedisCache) {
    return undefined;
  }

  if (!cache) {
    // Delay the Redis connection until the route receives traffic, and only
    // enable it in the deployed runtime. Local `next start` should stay
    // functional even if the hosted Redis endpoint is unavailable.
    cache = new RedisApolloCache(
      new Redis({
        url: env.KV_REST_API_URL,
        token: env.KV_REST_API_TOKEN,
      }),
    );
  }

  return cache;
}

const options = {
  context: async (req: NextRequest) => {
    const locale = req.headers.get("locale") || "en";
    const user = await getAuthenticatedUser();

    return Promise.resolve({ req, locale, user });
  },
};

function createServer() {
  const server = new ApolloServer<Context>({
    schema,
    allowBatchedHttpRequests: true,
    introspection: !isProduction,
    cache: getCache(),
    plugins: [
      ApolloServerPluginUsageReportingDisabled(),
      ApolloServerPluginInlineTraceDisabled(),
      isProduction
        ? ApolloServerPluginLandingPageProductionDefault({
            graphRef: `abdulachik-blog@current`,
            footer: false,
          })
        : ApolloServerPluginLandingPageLocalDefault({
            footer: false,
          }),
    ],
  });

  server.startInBackgroundHandlingStartupErrorsByLoggingAndFailingAllRequests();

  return server;
}

function getServer() {
  if (!serverPromise) {
    serverPromise = Promise.resolve(createServer());
  }

  return serverPromise;
}

function batchLimitResponse(count: number) {
  return Response.json(
    {
      errors: [
        {
          message: `Batch size limit exceeded. Received ${count} operations, maximum allowed is ${MAX_BATCH_SIZE}.`,
        },
      ],
    },
    { status: status.BAD_REQUEST },
  );
}

async function getRequestBody(
  request: NextRequest,
): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  const contentType = request.headers.get("content-type") ?? "";
  const mediaType = contentType.split(";")[0].trim().toLowerCase();
  const rawBody = await request.text();

  if (mediaType === "application/json" || mediaType.endsWith("+json")) {
    if (!rawBody) {
      return { ok: true, body: "" };
    }

    try {
      return { ok: true, body: JSON.parse(rawBody) as unknown };
    } catch {
      return {
        ok: false,
        response: Response.json(
          { errors: [{ message: "Invalid JSON request body" }] },
          { status: status.BAD_REQUEST },
        ),
      };
    }
  }

  return { ok: true, body: rawBody };
}

function getRequestHeaders(request: NextRequest) {
  const headers = new HeaderMap();
  request.headers.forEach((value, key) => {
    headers.set(key, value);
  });
  return headers;
}

async function executeGraphQLRequest(request: NextRequest) {
  const parsedBody = await getRequestBody(request);
  if (!parsedBody.ok) {
    return parsedBody.response;
  }

  if (
    Array.isArray(parsedBody.body) &&
    parsedBody.body.length > MAX_BATCH_SIZE
  ) {
    return batchLimitResponse(parsedBody.body.length);
  }

  const server = await getServer();
  const httpGraphQLResponse = await server.executeHTTPGraphQLRequest({
    context: () => options.context(request),
    httpGraphQLRequest: {
      body: parsedBody.body,
      headers: getRequestHeaders(request),
      method: request.method || "POST",
      search: request.nextUrl.search,
    },
  });

  const headers: Record<string, string> = {};
  for (const [key, value] of httpGraphQLResponse.headers) {
    headers[key] = value;
  }

  return new Response(
    httpGraphQLResponse.body.kind === "complete"
      ? httpGraphQLResponse.body.string
      : new ReadableStream({
          async pull(controller) {
            if (httpGraphQLResponse.body.kind !== "chunked") {
              controller.close();
              return;
            }

            const { value, done } =
              await httpGraphQLResponse.body.asyncIterator.next();
            if (done) {
              controller.close();
              return;
            }

            controller.enqueue(value);
          },
        }),
    {
      headers,
      status: httpGraphQLResponse.status || status.OK,
    },
  );
}

export const dynamic = "force-dynamic";
export const revalidate = 0;

export function OPTIONS() {
  return new Response(undefined, { status: status.OK });
}

export async function GET(request: NextRequest) {
  return await executeGraphQLRequest(request);
}

export async function POST(request: NextRequest) {
  return await executeGraphQLRequest(request);
}
