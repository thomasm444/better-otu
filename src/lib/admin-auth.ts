export const ADMIN_EMAILS = [
  "thomas.mitchinson@ontariotechu.net",
  "frankie.antoine@ontariotechu.net",
  "ruhma.lodhi@ontariotechu.net",
  "zainab.mehraban@ontariotechu.net",
] as const;

const ADMIN_EMAIL_SET = new Set<string>(ADMIN_EMAILS);

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return ADMIN_EMAIL_SET.has(email.trim().toLowerCase());
}
