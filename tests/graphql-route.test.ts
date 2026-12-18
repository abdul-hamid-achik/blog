import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  executeHTTPGraphQLRequest: vi.fn(),
}));

vi.mock("@apollo/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@apollo/server")>();
  class ApolloServerMock {
    constructor() {}

    startInBackgroundHandlingStartupErrorsByLoggingAndFailingAllRequests =
      vi.fn();

    executeHTTPGraphQLRequest = mocks.executeHTTPGraphQLRequest;
  }

  return { ...actual, ApolloServer: ApolloServerMock };
});
vi.mock("@apollo/server/plugin/disabled", () => ({
  ApolloServerPluginInlineTraceDisabled: vi.fn(() => ({})),
  ApolloServerPluginUsageReportingDisabled: vi.fn(() => ({})),
}));
vi.mock("@apollo/server/plugin/landingPage/default", () => ({
  ApolloServerPluginLandingPageLocalDefault: vi.fn(() => ({})),
  ApolloServerPluginLandingPageProductionDefault: vi.fn(() => ({})),
}));
vi.mock("@apollo/subgraph", () => ({
  buildSubgraphSchema: vi.fn(() => ({})),
}));
vi.mock("@/env.mjs", () => ({
  env: {
    KV_REST_API_URL: "https://redis.example",
    KV_REST_API_TOKEN: "redis-token",
  },
}));
vi.mock("@/lib/auth", () => ({ getAuthenticatedUser: vi.fn() }));
vi.mock("../app/api/graphql/resolvers", () => ({ default: {} }));
vi.mock("../app/api/graphql/typeDefs", () => ({ default: {} }));

import { GET, POST } from "../app/api/graphql/route";

function graphqlResponse(body: unknown) {
  return {
    headers: new Map([["content-type", "application/json"]]),
    status: 200,
    body: {
      kind: "complete" as const,
      string: JSON.stringify({ data: { received: body } }),
    },
  };
}

describe("GraphQL route request validation", () => {
  beforeEach(() => {
    mocks.executeHTTPGraphQLRequest.mockReset();
    mocks.executeHTTPGraphQLRequest.mockImplementation(
      ({ httpGraphQLRequest }: { httpGraphQLRequest: { body: unknown } }) =>
        Promise.resolve(graphqlResponse(httpGraphQLRequest.body)),
    );
  });

  it("rejects oversized JSON batches regardless of JSON media type", async () => {
    const batch = Array.from({ length: 6 }, () => ({
      query: "{ __typename }",
    }));

    for (const contentType of [
      "application/json",
      "application/json-patch+json",
      "application/graphql-response+json; charset=utf-8",
    ]) {
      const response = await POST(
        new NextRequest("http://localhost/api/graphql", {
          method: "POST",
          headers: { "content-type": contentType },
          body: JSON.stringify(batch),
        }),
      );

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        errors: [
          {
            message:
              "Batch size limit exceeded. Received 6 operations, maximum allowed is 5.",
          },
        ],
      });
    }

    expect(mocks.executeHTTPGraphQLRequest).not.toHaveBeenCalled();
  });

  it("parses JSON bodies once and forwards valid single operations", async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/graphql", {
        method: "POST",
        headers: { "content-type": "application/json-patch+json" },
        body: JSON.stringify({ query: "{ posts { title } }" }),
      }),
    );

    expect(response.status).toBe(200);
    expect(mocks.executeHTTPGraphQLRequest).toHaveBeenCalledOnce();
    const call = mocks.executeHTTPGraphQLRequest.mock.calls[0]?.[0] as {
      httpGraphQLRequest: { body: unknown };
    };
    expect(call.httpGraphQLRequest.body).toEqual({
      query: "{ posts { title } }",
    });
  });

  it("returns a GraphQL-shaped error for malformed JSON bodies", async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      errors: [{ message: "Invalid JSON request body" }],
    });
    expect(mocks.executeHTTPGraphQLRequest).not.toHaveBeenCalled();
  });

  it("keeps GET requests working without a JSON body", async () => {
    const response = await GET(
      new NextRequest("http://localhost/api/graphql?query=__typename"),
    );

    expect(response.status).toBe(200);
    expect(mocks.executeHTTPGraphQLRequest).toHaveBeenCalledOnce();
    const call = mocks.executeHTTPGraphQLRequest.mock.calls[0]?.[0] as {
      httpGraphQLRequest: { body: unknown; search: string; method: string };
    };
    expect(call.httpGraphQLRequest).toMatchObject({
      body: "",
      method: "GET",
      search: "?query=__typename",
    });
  });
});
