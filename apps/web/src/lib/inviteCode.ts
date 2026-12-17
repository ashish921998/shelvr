const INVITE_CODE = /^[2-9A-HJ-NP-Z]{8}$/;

export function inviteCodeFrom(segment: string): string | null {
  const code = segment.replace(/[\s-]/g, "").toUpperCase();
  return INVITE_CODE.test(code) ? code : null;
}
