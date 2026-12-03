import { z } from "zod";
import bcrypt from "bcryptjs";

/**
 * Validation rules for any password we are about to hash and store
 * (registration, password change, admin-created users).
 *
 * bcrypt only uses the first 72 bytes of its input and silently ignores the
 * rest, so a longer password would match any input sharing its first 72
 * bytes. Reject those instead of storing a weaker password than the user
 * chose. Multi-byte characters (accents, emoji) count as 2–4 bytes each.
 *
 * Login deliberately does not use this: it only compares against existing
 * hashes, and users who set a longer password earlier must still sign in.
 *
 * @param label - Field name used in error messages ("Password", "New password")
 */
export function newPasswordSchema(label: string) {
  return z
    .string()
    .min(8, `${label} must be at least 8 characters long`)
    .regex(
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/,
      `${label} must contain at least one uppercase letter, one lowercase letter, and one number`
    )
    .refine((password) => !bcrypt.truncates(password), {
      message: `${label} is too long. Use at most 72 characters (fewer if it contains accented letters or emoji).`,
    });
}
