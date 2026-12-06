import { createLocalJWKSet, errors, jwtVerify, type JSONWebKeySet } from "jose";
import { sha256Hex } from "./captureTokens";

const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

type GoogleIdTokenFailure =
  | "keys_unavailable"
  | "bad_signature"
  | "wrong_issuer"
  | "wrong_audience"
  | "expired"
  | "wrong_nonce"
  | "invalid";

export class GoogleIdTokenError extends Error {
  constructor(readonly code: GoogleIdTokenFailure) {
    super(`Google ID token rejected: ${code}`);
    this.name = "GoogleIdTokenError";
  }
}

type GoogleKeySource = () => Promise<JSONWebKeySet>;

async function loadKeys(keys: GoogleKeySource) {
  try {
    return createLocalJWKSet(await keys());
  } catch {
    throw new GoogleIdTokenError("keys_unavailable");
  }
}

function failureOf(error: unknown): GoogleIdTokenFailure {
  if (error instanceof errors.JWTExpired) return "expired";
  if (error instanceof errors.JWTClaimValidationFailed) {
    if (error.claim === "iss") return "wrong_issuer";
    if (error.claim === "aud") return "wrong_audience";
    return "invalid";
  }
  if (
    error instanceof errors.JWSSignatureVerificationFailed ||
    error instanceof errors.JWKSNoMatchingKey
  )
    return "bad_signature";
  return "invalid";
}

const text = (value: unknown) =>
  typeof value === "string" && value !== "" ? value : undefined;

export async function verifyGoogleIdToken({
  idToken,
  nonce,
  audiences,
  keys,
}: {
  idToken: string;
  nonce: string;
  audiences: string[];
  keys: GoogleKeySource;
}): Promise<{
  sub: string;
  email?: string;
  emailOwned?: boolean;
  name?: string;
  picture?: string;
}> {
  const keySet = await loadKeys(keys);
  const { payload } = await jwtVerify(idToken, keySet, {
    issuer: GOOGLE_ISSUERS,
    audience: audiences,
    algorithms: ["RS256"],
    requiredClaims: ["sub", "exp"],
  }).catch((error: unknown) => {
    throw new GoogleIdTokenError(failureOf(error));
  });
  if (typeof payload.sub !== "string" || payload.sub === "")
    throw new GoogleIdTokenError("invalid");
  if (payload.nonce !== (await sha256Hex(nonce)))
    throw new GoogleIdTokenError("wrong_nonce");
  const verified =
    payload.email_verified === true || payload.email_verified === "true";
  const email = verified ? text(payload.email) : undefined;
  const emailOwned =
    email?.toLowerCase().endsWith("@gmail.com") === true ||
    text(payload.hd) !== undefined;
  const name = text(payload.name);
  const picture = text(payload.picture);
  return {
    sub: payload.sub,
    ...(email ? { email, emailOwned } : {}),
    ...(name ? { name } : {}),
    ...(picture ? { picture } : {}),
  };
}
