"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { safeFetch } from "./model/safeFetch";

export const fetchKeys = internalAction({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async () => {
    const result = await safeFetch(
      "https://www.googleapis.com/oauth2/v3/certs",
      {
        timeoutMs: 5_000,
        maxBytes: 64 * 1024,
        allowContentType: (type) => type.startsWith("application/json"),
      },
    );
    return result.ok ? new TextDecoder().decode(result.bytes) : null;
  },
});
