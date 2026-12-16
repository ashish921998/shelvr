import { importPKCS8, SignJWT } from "jose";
import { z } from "zod";
import { internal } from "../_generated/api";
import { env, type ActionCtx } from "../_generated/server";
import { signEs256Jwt } from "./appleSigning";
import { logEvent } from "./log";
import {
  recipientError,
  type NativeKind,
  type Recipient,
} from "./notificationFields";

type PushProvider = "apns" | "fcm";

export type PushMessage = {
  title: string;
  body: string;
  data: { url: string; kind: string; notificationId: string };
  sound: "default";
  channelId: string;
};

type DirectTarget = {
  nativeToken: string;
  nativeKind: NativeKind;
  registrationId?: string;
};

type DirectRegistration = Partial<DirectTarget> & { token: string };

type ApnsCredentials = { keyId: string; teamId: string; privateKey: string };
type FcmCredentials = {
  projectId: string;
  clientEmail: string;
  privateKey: string;
};
type PushCredentials = { apns?: ApnsCredentials; fcm?: FcmCredentials };

type ProviderToken = {
  keyId: string;
  token: string;
  issuedAt: number;
  expiresAt: number;
};

type PushResponse = { status: number; apnsId: string | null; text: string };

const APNS_TOKEN_MS = 50 * 60 * 1000;
const FCM_REFRESH_MARGIN_MS = 5 * 60 * 1000;
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

const serviceAccountSchema = z.object({
  project_id: z.string().min(1),
  client_email: z.string().min(1),
  private_key: z.string().min(1),
});

const providerOf = (kind: NativeKind): PushProvider =>
  kind === "fcm" ? "fcm" : "apns";

function serviceAccount(text: string): FcmCredentials | undefined {
  try {
    const parsed = serviceAccountSchema.parse(JSON.parse(text));
    return {
      projectId: parsed.project_id,
      clientEmail: parsed.client_email,
      privateKey: parsed.private_key,
    };
  } catch {
    return undefined;
  }
}

function pushCredentials(): PushCredentials {
  const credentials: PushCredentials = {};
  const keyId = env.APNS_KEY_ID?.trim();
  const teamId = env.APNS_TEAM_ID?.trim();
  const privateKey = env.APNS_PRIVATE_KEY?.trim();
  if (keyId && teamId && privateKey)
    credentials.apns = { keyId, teamId, privateKey };
  else if (keyId || teamId || privateKey)
    logEvent("warn", "direct_push_credentials_malformed", { kind: "apns" });
  const account = env.FCM_SERVICE_ACCOUNT?.trim();
  if (account) {
    credentials.fcm = serviceAccount(account);
    if (credentials.fcm === undefined)
      logEvent("warn", "direct_push_credentials_malformed", { kind: "fcm" });
  }
  return credentials;
}

async function pushFetch(
  url: string,
  headers: Record<string, string>,
  body: string,
): Promise<PushResponse> {
  const response = await fetch(url, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(20_000),
  });
  return {
    status: response.status,
    apnsId: response.headers.get("apns-id"),
    text: await response.text(),
  };
}

async function mintApnsToken(
  credentials: ApnsCredentials,
  now: number,
): Promise<ProviderToken> {
  const token = await signEs256Jwt(
    credentials.privateKey,
    { kid: credentials.keyId },
    { iss: credentials.teamId, iat: Math.floor(now / 1000) },
  );
  return {
    keyId: credentials.keyId,
    token,
    issuedAt: now,
    expiresAt: now + APNS_TOKEN_MS,
  };
}

async function mintFcmToken(
  credentials: FcmCredentials,
  now: number,
): Promise<ProviderToken> {
  const iat = Math.floor(now / 1000);
  const assertion = await new SignJWT({ scope: FCM_SCOPE })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(credentials.clientEmail)
    .setAudience(GOOGLE_TOKEN_URL)
    .setIssuedAt(iat)
    .setExpirationTime(iat + 3600)
    .sign(await importPKCS8(credentials.privateKey, "RS256"));
  const response = await pushFetch(
    GOOGLE_TOKEN_URL,
    { "Content-Type": "application/x-www-form-urlencoded" },
    new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
  );
  if (response.status !== 200)
    throw new Error(`fcm_token_http_${response.status}`);
  const granted = z
    .object({ access_token: z.string().min(1), expires_in: z.number() })
    .parse(JSON.parse(response.text));
  return {
    keyId: credentials.clientEmail,
    token: granted.access_token,
    issuedAt: now,
    expiresAt: now + granted.expires_in * 1000 - FCM_REFRESH_MARGIN_MS,
  };
}

function mint(
  provider: PushProvider,
  credentials: PushCredentials,
  now: number,
): Promise<ProviderToken> | undefined {
  if (provider === "apns")
    return credentials.apns && mintApnsToken(credentials.apns, now);
  return credentials.fcm && mintFcmToken(credentials.fcm, now);
}

async function providerToken(
  ctx: ActionCtx,
  provider: PushProvider,
  credentials: PushCredentials,
): Promise<string | undefined> {
  const keyId =
    provider === "apns"
      ? credentials.apns?.keyId
      : credentials.fcm?.clientEmail;
  if (keyId === undefined) return undefined;
  try {
    const cached: ProviderToken | null = await ctx.runQuery(
      internal.notificationDelivery.providerToken,
      { provider },
    );
    const now = Date.now();
    if (cached?.keyId === keyId && cached.expiresAt > now) return cached.token;
    const minted = await mint(provider, credentials, now);
    if (minted === undefined) return undefined;
    const token: string = await ctx.runMutation(
      internal.notificationDelivery.storeProviderToken,
      { provider, ...minted },
    );
    return token;
  } catch {
    logEvent("warn", "direct_push_fallback", {
      kind: provider,
      status: 0,
      reason: "token_mint_failed",
    });
    return undefined;
  }
}

export function apnsRequest(
  target: DirectTarget,
  message: PushMessage,
  collapseId: string,
  expiresAt: number,
) {
  const production = target.nativeKind === "apns";
  return {
    url: `https://${production ? "api.push.apple.com" : "api.sandbox.push.apple.com"}/3/device/${encodeURIComponent(target.nativeToken)}`,
    headers: {
      "apns-topic": production ? "app.shelvr.save" : "app.shelvr.save.preview",
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-collapse-id": collapseId,
      "apns-expiration": String(Math.floor(expiresAt / 1000)),
    },
    body: {
      aps: {
        alert: { title: message.title, body: message.body },
        sound: message.sound,
      },
      ...message.data,
      ...(target.registrationId !== undefined && {
        registrationId: target.registrationId,
      }),
    },
  };
}

export function fcmRequest(
  projectId: string,
  target: DirectTarget,
  message: PushMessage,
  collapseId: string,
  maxAgeMs: number,
) {
  return {
    url: `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
    body: {
      message: {
        token: target.nativeToken,
        data: {
          title: message.title,
          message: message.body,
          channelId: message.channelId,
          tag: collapseId,
          body: JSON.stringify({
            ...message.data,
            ...(target.registrationId !== undefined && {
              registrationId: target.registrationId,
            }),
          }),
        },
        android: {
          priority: "HIGH",
          ttl: `${Math.floor(maxAgeMs / 1000)}s`,
          collapse_key: collapseId,
        },
      },
    },
  };
}

const reasonCode = (reason: unknown): string =>
  typeof reason === "string" && /^[A-Za-z_]{1,64}$/.test(reason)
    ? reason
    : "unknown";

function errorReason(target: DirectTarget, text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (target.nativeKind !== "fcm")
      return reasonCode(z.object({ reason: z.string() }).parse(parsed).reason);
    const { error } = z
      .object({
        error: z.object({
          status: z.string().optional(),
          details: z
            .array(z.object({ errorCode: z.string().optional() }))
            .optional(),
        }),
      })
      .parse(parsed);
    return reasonCode(
      error.details?.find((detail) => detail.errorCode)?.errorCode ??
        error.status,
    );
  } catch {
    return "unknown";
  }
}

function delivered(
  recipient: Recipient,
  target: DirectTarget,
  response: PushResponse,
): Recipient {
  let ticketId = response.apnsId ?? undefined;
  if (target.nativeKind === "fcm") {
    try {
      ticketId = z
        .object({ name: z.string() })
        .parse(JSON.parse(response.text)).name;
    } catch {
      ticketId = undefined;
    }
  }
  return {
    token: recipient.token,
    locale: recipient.locale,
    state: "delivered",
    ticketId,
  };
}

async function sendDirect(
  recipient: Recipient,
  target: DirectTarget,
  authorization: string,
  projectId: string,
  message: PushMessage,
  collapseId: string,
  maxAgeMs: number,
): Promise<Recipient | null> {
  const fcm = target.nativeKind === "fcm";
  const request = fcm
    ? {
        headers: {},
        ...fcmRequest(projectId, target, message, collapseId, maxAgeMs),
      }
    : apnsRequest(target, message, collapseId, Date.now() + maxAgeMs);
  let response: PushResponse;
  try {
    response = await pushFetch(
      request.url,
      {
        ...request.headers,
        authorization: `${fcm ? "Bearer" : "bearer"} ${authorization}`,
        "Content-Type": "application/json",
      },
      JSON.stringify(request.body),
    );
  } catch (error) {
    const timedOut = ["TimeoutError", "AbortError"].includes(
      (error as Error | undefined)?.name ?? "",
    );
    logEvent(
      "warn",
      timedOut ? "direct_push_timeout" : "direct_push_fallback",
      {
        kind: target.nativeKind,
        status: 0,
        reason: timedOut ? "timeout" : "network_error",
      },
    );
    return timedOut ? { ...recipient, error: "direct_push_timeout" } : null;
  }
  if (response.status >= 200 && response.status < 300)
    return delivered(recipient, target, response);
  const reason = errorReason(target, response.text);
  if (fcm ? reason === "UNREGISTERED" : response.status === 410)
    return recipientError(recipient, "DeviceNotRegistered");
  logEvent("warn", "direct_push_fallback", {
    kind: target.nativeKind,
    status: response.status,
    reason,
  });
  return null;
}

export async function sendDirectPushes(
  ctx: ActionCtx,
  recipients: Recipient[],
  registrations: DirectRegistration[],
  collapseId: string,
  maxAgeMs: number,
  message: (recipient: Recipient) => PushMessage,
  maySend: () => Promise<boolean> = async () => true,
): Promise<Map<string, Recipient>> {
  const native = recipients.flatMap((recipient) => {
    const registration = registrations.find(
      (candidate) => candidate.token === recipient.token,
    );
    return recipient.state === "pending" &&
      registration?.nativeToken !== undefined &&
      registration.nativeKind !== undefined
      ? [
          {
            recipient,
            target: {
              nativeToken: registration.nativeToken,
              nativeKind: registration.nativeKind,
              registrationId: registration.registrationId,
            },
          },
        ]
      : [];
  });
  if (native.length === 0) return new Map();
  const credentials = pushCredentials();
  const tokens: Partial<Record<PushProvider, string>> = {};
  for (const provider of new Set(
    native.map(({ target }) => providerOf(target.nativeKind)),
  ))
    tokens[provider] = await providerToken(ctx, provider, credentials);
  if (!(await maySend())) return new Map();
  const sent = await Promise.all(
    native.map(async ({ recipient, target }) => {
      const authorization = tokens[providerOf(target.nativeKind)];
      if (authorization === undefined) return [];
      const outcome = await sendDirect(
        recipient,
        target,
        authorization,
        credentials.fcm?.projectId ?? "",
        message(recipient),
        collapseId,
        maxAgeMs,
      );
      return outcome === null ? [] : [[recipient.token, outcome] as const];
    }),
  );
  return new Map(sent.flat());
}
