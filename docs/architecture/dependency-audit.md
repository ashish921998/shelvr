# Dependency audit baseline

`pnpm run audit` blocks on unbaselined high and critical advisories. The baseline
in `package.json` is an exception list, not evidence that those packages are
patched. Recheck each entry when updating dependencies.

As of 2026-12-14 the baseline is empty. Its last five entries, among them
[GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) (braces in
build tooling) and [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)
(Zod 3, which Expo CLI required), stopped matching anything once the Expo app left the
workspace, and `pnpm run audit` passes without them. Zod stays pinned to 4.6.7 through a
version-scoped override.

## Quantum-breakable signing keys

As of 2026-12-06, the Convex Auth session key is RSA, which a large quantum
computer could break. `apps/backend/generateKeys.mjs` makes an RS256 key because
`@convex-dev/auth` 0.0.98 loads `JWT_PRIVATE_KEY` as RS256 and signs every
session token with `alg: "RS256"`. A post-quantum key such as ML-DSA cannot be
used until Convex Auth signs with it and the Convex deployment accepts it.
Version 2.1.0 moves to ES256, an elliptic-curve algorithm that is no safer.
Never put a non-RSA key in `JWT_PRIVATE_KEY` to change the algorithm: 0.0.98
cannot load it as RS256, so every sign-in and token refresh fails until an RSA
key is restored.

`pnpm-lock.yaml` also keeps jose 5.10.0, which has no ML-DSA support. Only
`@convex-dev/auth` pulls it in; 0.0.99 and 2.1.0 still declare `jose: ^5.2.2`.
Do not force jose 6 under it with an override: an override does not change
the signer's algorithm (RS256 in 0.0.98, ES256 in 2.1.0), and the package does
not declare support for jose 6.

Recheck both when bumping `@convex-dev/auth`: its jose range, and the algorithm
its token signer uses.
