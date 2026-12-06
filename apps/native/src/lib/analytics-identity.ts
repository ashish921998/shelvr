import { useEffect, useRef } from "react";
import { useConvexAuth } from "convex/react";
import { analytics } from "@/lib/analytics";
import { useCurrentUser } from "@/lib/current-user";
import { queryClient } from "@/lib/query-client";

export function useAnalyticsIdentity(): null {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { data: user, isFetching } = useCurrentUser();
  const identifiedUserId = useRef<string | undefined>(undefined);
  const clearedUnauthenticatedUserCache = useRef(false);
  const pendingReset = useRef<Promise<void> | undefined>(undefined);

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated) {
      pendingReset.current = analytics.resetIfIdentified();
      identifiedUserId.current = undefined;
      if (!clearedUnauthenticatedUserCache.current) {
        clearedUnauthenticatedUserCache.current = true;
        queryClient.removeQueries({
          predicate: (query) => query.queryKey[0] === "convexQuery",
        });
      }
      return;
    }

    clearedUnauthenticatedUserCache.current = false;

    if (isFetching || !user || identifiedUserId.current === user._id) {
      return;
    }

    let cancelled = false;
    void Promise.resolve(pendingReset.current).then(() => {
      if (cancelled || identifiedUserId.current === user._id) return;
      analytics.identify(user._id);
      analytics.capture("auth_completed");
      identifiedUserId.current = user._id;
    });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isLoading, isFetching, user]);

  return null;
}
