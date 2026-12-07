import { createSign } from "node:crypto";

const PACKAGE = "app.shelvr.save";
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}`;

const base64url = (value) => Buffer.from(value).toString("base64url");

async function accessToken(key) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({
      iss: key.client_email,
      scope: "https://www.googleapis.com/auth/androidpublisher",
      aud: key.token_uri,
      iat: now,
      exp: now + 600,
    }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const assertion = `${header}.${claims}.${signer.sign(key.private_key, "base64url")}`;
  const response = await fetch(key.token_uri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!response.ok)
    throw new Error(`Google token request failed: ${response.status}`);
  return (await response.json()).access_token;
}

async function call(token, method, path) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok)
    throw new Error(
      `Play ${method} ${path.replace(/\/edits\/[^/]+/, "/edits/…")} failed: ${response.status}`,
    );
  return method === "DELETE" ? {} : response.json();
}

function highestVersionCode({ bundles = [] }, { apks = [] }) {
  return [...bundles, ...apks].reduce(
    (highest, artifact) => Math.max(highest, Number(artifact.versionCode) || 0),
    0,
  );
}

function serviceAccountKey() {
  try {
    return JSON.parse(
      Buffer.from(
        process.env.PLAY_SERVICE_ACCOUNT_KEY ?? "",
        "base64",
      ).toString("utf8"),
    );
  } catch {
    throw new Error(
      "PLAY_SERVICE_ACCOUNT_KEY is not base64 service-account JSON",
    );
  }
}

const key = serviceAccountKey();
const token = await accessToken(key);
const { id } = await call(token, "POST", "/edits");
try {
  const bundles = await call(token, "GET", `/edits/${id}/bundles`);
  const apks = await call(token, "GET", `/edits/${id}/apks`);
  process.stdout.write(String(highestVersionCode(bundles, apks)));
} finally {
  await call(token, "DELETE", `/edits/${id}`);
}
