import { describe, expect, it, vi } from "vitest";
import {
  BrokerClient,
  BrokerHttpError,
  BrokerNetworkError,
} from "../../src/mcp/broker-client.js";

function jsonResponse(body: unknown, init: { status?: number } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json" },
  });
}

describe("BrokerClient", () => {
  it("posts JSON with bearer token to /v1/delegate/submit", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({ task_id: "t1" }),
    );
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033/",
      bearerToken: "secret-xyz",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const result = await client.submit({ envelope_version: 1, prompt: "hi" });

    expect(result).toEqual({ task_id: "t1" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("http://broker.test:3033/v1/delegate/submit");
    expect(init?.method).toBe("POST");
    const headers = init?.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer secret-xyz");
    expect(headers["content-type"]).toBe("application/json");
    expect(JSON.parse(init?.body as string)).toEqual({
      envelope_version: 1,
      prompt: "hi",
    });
  });

  it("issues GET on /v1/delegate/models without a body", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ alias_map: {}, runtimes: [] }),
    );
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033",
      bearerToken: "tk",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await client.models();

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("http://broker.test:3033/v1/delegate/models");
    expect(init?.method).toBe("GET");
    expect(init?.body).toBeUndefined();
  });

  it("posts friction reports to the authenticated shared endpoint", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ ok: true, namespace: "signals/friction", key: "event-1" }, { status: 201 }),
    );
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033",
      bearerToken: "tk",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await client.reportFriction({
      friction_type: "tool_failure",
      severity: "high",
      summary: "failed",
      detail: "details",
    });

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("http://broker.test:3033/v1/friction/report");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toMatchObject({
      friction_type: "tool_failure",
      event_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
  });

  it("retries an ambiguous friction transport failure with the same event id", async () => {
    const fetchImpl = vi.fn()
      .mockRejectedValueOnce(new Error("ECONNRESET"))
      .mockResolvedValueOnce(jsonResponse({
        ok: true,
        namespace: "signals/friction",
        key: "event-1",
        deduplicated: true,
      }, { status: 201 }));
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033",
      bearerToken: "tk",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await client.reportFriction({
      friction_type: "connectivity",
      severity: "medium",
      summary: "connection reset",
      detail: "response was ambiguous",
    });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(fetchImpl.mock.calls[0]![1]?.body as string);
    const secondBody = JSON.parse(fetchImpl.mock.calls[1]![1]?.body as string);
    expect(firstBody.event_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(secondBody.event_id).toBe(firstBody.event_id);
  });

  it("does not retry a friction HTTP error", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(
      { error: "policy_rejected" },
      { status: 400 },
    ));
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033",
      bearerToken: "tk",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(client.reportFriction({
      friction_type: "ambiguity",
      severity: "low",
      summary: "bad request",
      detail: "the server rejected it",
    })).rejects.toBeInstanceOf(BrokerHttpError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("posts learning-loop operations to their authenticated endpoints", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }));
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033",
      bearerToken: "tk",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await client.experimentCreate({ experiment_id: "exp-1" });
    await client.experimentObserve({ experiment_id: "exp-1", run_id: "r1" });
    await client.experimentRate({ experiment_id: "exp-1", run_id: "r1" });
    await client.experimentStatus({ experiment_id: "exp-1" });
    await client.experimentPromote({ experiment_id: "exp-1" });

    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      "http://broker.test:3033/v1/learning/experiments/create",
      "http://broker.test:3033/v1/learning/experiments/observe",
      "http://broker.test:3033/v1/learning/experiments/rate",
      "http://broker.test:3033/v1/learning/experiments/status",
      "http://broker.test:3033/v1/learning/experiments/promote",
    ]);
    for (const [, init] of fetchImpl.mock.calls) expect(init?.method).toBe("POST");
  });

  it("returns {} for 204 No Content", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 204 }),
    );
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033",
      bearerToken: "tk",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const result = await client.rate({ task_id: "t1", rating: "pass" });
    expect(result).toEqual({});
  });

  it("throws BrokerHttpError with parsed body on non-2xx responses", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: "bad-request", detail: "missing field" }, { status: 400 }),
    );
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033",
      bearerToken: "tk",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(client.submit({})).rejects.toMatchObject({
      name: "BrokerHttpError",
      httpStatus: 400,
      body: { error: "bad-request", detail: "missing field" },
    });
  });

  it("falls back to {raw: text} when error body is not JSON", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response("upstream timeout", {
          status: 503,
          headers: { "content-type": "text/plain" },
        }),
    );
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033",
      bearerToken: "tk",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    try {
      await client.submit({});
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(BrokerHttpError);
      const httpErr = err as BrokerHttpError;
      expect(httpErr.httpStatus).toBe(503);
      expect(httpErr.body).toEqual({ raw: "upstream timeout" });
    }
  });

  it("wraps fetch errors in BrokerNetworkError", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033",
      bearerToken: "tk",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(client.submit({})).rejects.toBeInstanceOf(BrokerNetworkError);
  });

  it("converts AbortError into BrokerNetworkError with timeout context", async () => {
    const fetchImpl = vi.fn(async () => {
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    });
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033",
      bearerToken: "tk",
      requestTimeoutMs: 5,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(client.submit({})).rejects.toMatchObject({
      name: "BrokerNetworkError",
      message: expect.stringContaining("timed out"),
    });
  });

  it("strips a trailing slash from baseUrl", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}));
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033/",
      bearerToken: "tk",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await client.models();
    const [url] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("http://broker.test:3033/v1/delegate/models");
  });

  it("rejects baseUrl with userinfo so the bearer token cannot be misrouted (F5)", () => {
    expect(
      () =>
        new BrokerClient({
          baseUrl: "http://attacker:pass@broker.test:3033",
          bearerToken: "tk",
        }),
    ).toThrowError(/userinfo/);
  });

  it("rejects baseUrl with a query string (F5)", () => {
    expect(
      () =>
        new BrokerClient({
          baseUrl: "http://broker.test:3033/?evil=1",
          bearerToken: "tk",
        }),
    ).toThrowError(/query string|fragment/);
  });

  it("rejects baseUrl with a path prefix (F5)", () => {
    expect(
      () =>
        new BrokerClient({
          baseUrl: "http://broker.test:3033/some/prefix",
          bearerToken: "tk",
        }),
    ).toThrowError(/path prefix/);
  });

  it("rejects non-http(s) schemes (F5)", () => {
    expect(
      () =>
        new BrokerClient({
          baseUrl: "ftp://broker.test:3033",
          bearerToken: "tk",
        }),
    ).toThrowError(/http\(s\)/);
  });

  it("rejects malformed URLs (F5)", () => {
    expect(
      () =>
        new BrokerClient({
          baseUrl: "not a url",
          bearerToken: "tk",
        }),
    ).toThrowError(/not a valid URL/);
  });

  it("retries list() and models() once on transient non-timeout network errors (HUGIN-400)", async () => {
    const listFetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("ECONNRESET"))
      .mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033",
      bearerToken: "tk",
      fetchImpl: listFetch as unknown as typeof fetch,
    });
    expect(await client.list({ limit: 3 })).toEqual({ rows: [], total: 0 });
    expect(listFetch).toHaveBeenCalledTimes(2);

    const modelsFetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("UND_ERR_SOCKET"))
      .mockResolvedValueOnce(jsonResponse({ aliases: [] }));
    const modelsClient = new BrokerClient({
      baseUrl: "http://broker.test:3033",
      bearerToken: "tk",
      fetchImpl: modelsFetch as unknown as typeof fetch,
    });
    expect(await modelsClient.models()).toEqual({ aliases: [] });
    expect(modelsFetch).toHaveBeenCalledTimes(2);
  });

  it("does not retry list() on timeout abort (HUGIN-400)", async () => {
    const fetchImpl = vi.fn(async () => {
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    });
    const client = new BrokerClient({
      baseUrl: "http://broker.test:3033",
      bearerToken: "tk",
      requestTimeoutMs: 5,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(client.list({ limit: 3 })).rejects.toMatchObject({
      name: "BrokerNetworkError",
      isTimeout: true,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
