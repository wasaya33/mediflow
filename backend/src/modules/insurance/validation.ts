import { z } from "zod";
import { clearableOnUpdate } from "../../shared/utils/validation";

const relationshipSchema = z.enum(["Self", "Spouse", "Child", "Other"]);

const expirationDateSchema = z
  .string()
  .refine((val) => !isNaN(Date.parse(val)), {
    message: "Valid expiration date (ISO format) is required",
  });

export const createInsuranceSchema = z.object({
  patientId: z.string().trim().min(1, "Patient ID is required"),
  insurerName: z.string().trim().min(1, "Insurer name is required"),
  memberId: z.string().trim().min(1, "Member ID is required"),
  groupNumber: z.string().trim().optional(),
  policyNumber: z.string().trim().optional(),
  effectiveDate: z
    .string()
    .refine((val) => !isNaN(Date.parse(val)), {
      message: "Valid effective date (ISO format) is required",
    }),
  expirationDate: z
    .string()
    .optional()
    .or(z.literal(""))
    .transform((val) => (val === "" ? undefined : val))
    .refine((val) => !val || !isNaN(Date.parse(val)), {
      message: "Valid expiration date (ISO format) is required",
    }),
  relationship: relationshipSchema.default("Self"),
  copay: z.coerce.number().min(0, "Copay must be a positive number").optional(),
  deductible: z.coerce.number().min(0, "Deductible must be a positive number").optional(),
});

// Zod 4 still applies a field's .default() inside .partial(), so an update
// that omitted relationship would silently reset it to "Self". Redeclare the
// field without a default so omitted fields stay untouched.
export const updateInsuranceSchema = createInsuranceSchema
  .extend({ relationship: relationshipSchema })
  .partial()
  .extend({
    // "" removes the expiration date instead of being ignored
    expirationDate: clearableOnUpdate(expirationDateSchema),
  });

export type CreateInsuranceInput = z.infer<typeof createInsuranceSchema>;
export type UpdateInsuranceInput = z.infer<typeof updateInsuranceSchema>;
