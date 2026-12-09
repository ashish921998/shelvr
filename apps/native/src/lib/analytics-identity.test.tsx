// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useAnalyticsIdentity } from "./analytics-identity";

const mock = vi.hoisted(() => ({
  isAuthenticated: false,
  isLoading: false,
  isFetching: false,
  user: undefined as { _id: string } | undefined,
  identify: vi.fn(),
  capture: vi.fn(),
  captureError: vi.fn(),
  resetIfIdentified: vi.fn(),
  removeQueries: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({
    isAuthenticated: mock.isAuthenticated,
    isLoading: mock.isLoading,
  }),
}));
vi.mock("@/lib/current-user", () => ({
  useCurrentUser: () => ({ data: mock.user, isFetching: mock.isFetching }),
}));
vi.mock("@/lib/analytics", () => ({
  analytics: {
    identify: mock.identify,
    capture: mock.capture,
    captureError: mock.captureError,
    resetIfIdentified: mock.resetIfIdentified,
  },
}));
vi.mock("@/lib/query-client", () => ({
  queryClient: { removeQueries: mock.removeQueries },
}));

describe("useAnalyticsIdentity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.isAuthenticated = false;
    mock.isLoading = false;
    mock.isFetching = false;
    mock.user = undefined;
  });

  it("does nothing while Convex Auth restores the stored token", () => {
    mock.isLoading = true;
    renderHook(() => useAnalyticsIdentity());
    expect(mock.resetIfIdentified).not.toHaveBeenCalled();
    expect(mock.removeQueries).not.toHaveBeenCalled();
    expect(mock.identify).not.toHaveBeenCalled();
  });

  it("resets analytics and clears only Convex cache entries when signed out", () => {
    renderHook(() => useAnalyticsIdentity());
    expect(mock.resetIfIdentified).toHaveBeenCalledOnce();
    expect(mock.removeQueries).toHaveBeenCalledOnce();
    const { predicate } = mock.removeQueries.mock.calls[0][0] as {
      predicate: (query: { queryKey: unknown[] }) => boolean;
    };
    expect(predicate({ queryKey: ["convexQuery"] })).toBe(true);
    expect(predicate({ queryKey: ["otherKey"] })).toBe(false);
    expect(mock.identify).not.toHaveBeenCalled();
  });

  it("clears the Convex cache again after a later sign-out", () => {
    const hook = renderHook(() => useAnalyticsIdentity());
    mock.isAuthenticated = true;
    mock.user = { _id: "user_1" };
    hook.rerender();
    mock.isAuthenticated = false;
    mock.user = undefined;
    hook.rerender();
    expect(mock.removeQueries).toHaveBeenCalledTimes(2);
  });

  it("resets through the conditional path when signing out before the user query resolved", () => {
    mock.isAuthenticated = true;
    mock.isFetching = true;
    mock.user = undefined;
    const hook = renderHook(() => useAnalyticsIdentity());
    expect(mock.identify).not.toHaveBeenCalled();
    expect(mock.resetIfIdentified).not.toHaveBeenCalled();

    mock.isAuthenticated = false;
    mock.isFetching = false;
    hook.rerender();
    expect(mock.identify).not.toHaveBeenCalled();
    expect(mock.resetIfIdentified).toHaveBeenCalledOnce();
    expect(mock.removeQueries).toHaveBeenCalledOnce();
  });

  it("resets when the session expires without a user action", async () => {
    mock.isAuthenticated = true;
    mock.user = { _id: "user_1" };
    const hook = renderHook(() => useAnalyticsIdentity());
    await act(async () => {});
    expect(mock.identify).toHaveBeenCalledWith("user_1");

    mock.isAuthenticated = false;
    mock.user = undefined;
    hook.rerender();
    expect(mock.resetIfIdentified).toHaveBeenCalledOnce();
    expect(mock.removeQueries).toHaveBeenCalledOnce();
  });

  it("re-identifies a different account after the reset", async () => {
    mock.isAuthenticated = true;
    mock.user = { _id: "user_1" };
    const hook = renderHook(() => useAnalyticsIdentity());
    await act(async () => {});

    mock.isAuthenticated = false;
    mock.user = undefined;
    hook.rerender();

    mock.isAuthenticated = true;
    mock.user = { _id: "user_2" };
    hook.rerender();
    await act(async () => {});
    expect(mock.resetIfIdentified).toHaveBeenCalledOnce();
    expect(mock.identify).toHaveBeenNthCalledWith(1, "user_1");
    expect(mock.identify).toHaveBeenNthCalledWith(2, "user_2");
    expect(mock.identify).toHaveBeenCalledTimes(2);
  });

  it("identifies once per account once the user query reconnects", async () => {
    mock.isAuthenticated = true;
    mock.isFetching = true;
    mock.user = { _id: "user_1" };
    const hook = renderHook(() => useAnalyticsIdentity());
    expect(mock.identify).not.toHaveBeenCalled();
    mock.isFetching = false;
    hook.rerender();
    await act(async () => {});
    expect(mock.identify).toHaveBeenCalledWith("user_1");
    expect(mock.capture).toHaveBeenCalledWith("auth_completed");
    hook.rerender();
    await act(async () => {});
    expect(mock.identify).toHaveBeenCalledOnce();
  });

  it("identifies only after a pending sign-out reset settles", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mock.resetIfIdentified.mockReturnValue(gate);
    mock.isAuthenticated = false;
    const hook = renderHook(() => useAnalyticsIdentity());
    mock.isAuthenticated = true;
    mock.isFetching = false;
    mock.user = { _id: "user_1" };
    hook.rerender();
    await act(async () => {});
    expect(mock.identify).not.toHaveBeenCalled();
    release();
    await act(async () => {});
    expect(mock.identify).toHaveBeenCalledWith("user_1");
  });

  it("does not identify without a fetched user record", () => {
    mock.isAuthenticated = true;
    mock.isFetching = false;
    mock.user = undefined;
    renderHook(() => useAnalyticsIdentity());
    expect(mock.identify).not.toHaveBeenCalled();
    expect(mock.capture).not.toHaveBeenCalled();
  });
});
