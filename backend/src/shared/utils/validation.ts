import { z } from "zod";

/**
 * Wraps an optional field for an update schema so that an empty string
 * clears it.
 *
 * Create schemas turn "" into undefined ("not given"). Reused in an update
 * schema, that same rule makes the service skip the field, so when a user
 * empties an input in an edit form the old value silently stays. Here ""
 * becomes null, which the update services already store as a cleared field.
 * Any other value must still pass `schema`, and an absent field stays
 * undefined (left untouched).
 */
export function clearableOnUpdate<T extends z.ZodType>(schema: T) {
  return z.union([z.literal("").transform(() => null), schema]).optional();
}
