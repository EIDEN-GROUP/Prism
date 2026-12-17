import bcrypt from "bcryptjs";
export const hashPassword = (p: string) => bcrypt.hash(p, 12);
export const verifyPassword = (p: string, h: string) => bcrypt.compare(p, h);
export function isStrongPassword(p: string) {
  return p.length >= 10 && /[a-zA-Z]/.test(p) && /\d/.test(p);
}
