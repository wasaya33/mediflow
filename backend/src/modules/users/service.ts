import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { Prisma, UserRole } from "@prisma/client";
import { prisma } from "../../config/db";
import { env } from "../../config/env";
import { Role } from "../../config/constants";
import {
  ConflictError,
  NotFoundError,
  ForbiddenError,
} from "../../shared/errors/AppError";
import { PaginationMeta } from "../../shared/types";
import {
  CreateUserInput,
  UpdateUserInput,
  UserQueryInput,
} from "./validation";

// Reusable user projection excluding passwordHash
const userSafeSelect = {
  id: true,
  organizationId: true,
  name: true,
  email: true,
  role: true,
  phone: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
};

/**
 * Generate a random temporary password for a user created without one.
 * 12 random bytes encode to 16 base64url characters (~96 bits of entropy).
 * Regenerates until the result also meets the password policy (lowercase,
 * uppercase and a digit), which happens within a few tries at most.
 */
function generateTemporaryPassword(): string {
  let password: string;
  do {
    password = randomBytes(12).toString("base64url");
  } while (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password));
  return password;
}

/**
 * PLATFORM_ADMIN is reserved for MediFlow staff and bypasses every role check,
 * so organization admins must not be able to grant it, including to
 * themselves. Only an existing platform admin may grant or remove it.
 *
 * @param actorRole - Role of the user making the change
 * @param fromRole - The target user's current role (undefined when creating)
 * @param toRole - The role being assigned (undefined when it is not changing)
 * @throws ForbiddenError if a non-platform-admin grants or removes PLATFORM_ADMIN
 */
function assertCanAssignRole(
  actorRole: Role,
  fromRole: UserRole | undefined,
  toRole: UserRole | undefined
): void {
  if (toRole === undefined || toRole === fromRole) return;
  if (actorRole === UserRole.PLATFORM_ADMIN) return;

  if (toRole === UserRole.PLATFORM_ADMIN || fromRole === UserRole.PLATFORM_ADMIN) {
    throw new ForbiddenError(
      "Only platform administrators can grant or remove the PLATFORM_ADMIN role."
    );
  }
}

/**
 * Only a platform admin may deactivate or reactivate a PLATFORM_ADMIN
 * account. Otherwise an organization admin could lock MediFlow staff out of
 * their organization, or re-enable a staff account the platform team had
 * disabled.
 *
 * @param actorRole - Role of the user making the change
 * @param targetRole - Current role of the account being (de)activated
 * @throws ForbiddenError if a non-platform-admin targets a PLATFORM_ADMIN
 */
function assertCanChangeActiveStatus(actorRole: Role, targetRole: UserRole): void {
  if (targetRole === UserRole.PLATFORM_ADMIN && actorRole !== UserRole.PLATFORM_ADMIN) {
    throw new ForbiddenError(
      "Only platform administrators can activate or deactivate a platform administrator account."
    );
  }
}

export class UserService {
  /**
   * List users in the organization with pagination and filters.
   * Strictly enforces organizationId tenant isolation.
   */
  async getUsers(orgId: string, query: UserQueryInput) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.UserWhereInput = {
      organizationId: orgId,
      ...(query.role && { role: query.role }),
      ...(query.isActive !== undefined && { isActive: query.isActive }),
      ...(query.search && {
        OR: [
          { name: { contains: query.search, mode: "insensitive" } },
          { email: { contains: query.search, mode: "insensitive" } },
        ],
      }),
    };

    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: userSafeSelect,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
    ]);

    const totalPages = Math.ceil(total / limit) || 1;
    const meta: PaginationMeta = {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
    };

    return { users, meta };
  }

  /**
   * Fetch a single user by ID within the current organization.
   */
  async getUserById(orgId: string, userId: string) {
    const user = await prisma.user.findFirst({
      where: {
        id: userId,
        organizationId: orgId,
      },
      select: userSafeSelect,
    });

    if (!user) {
      throw new NotFoundError("User");
    }

    return user;
  }

  /**
   * Create a new user inside the organization.
   */
  async createUser(
    orgId: string,
    createdById: string,
    data: CreateUserInput,
    creatorRole: Role
  ) {
    assertCanAssignRole(creatorRole, undefined, data.role);

    const normalizedEmail = data.email.toLowerCase().trim();

    // Check if email is already taken in this organization
    const existing = await prisma.user.findFirst({
      where: {
        organizationId: orgId,
        email: normalizedEmail,
      },
    });

    if (existing) {
      throw new ConflictError(
        `A user with email '${normalizedEmail}' already exists in your organization.`
      );
    }

    // Use the admin-provided password, or a random temporary one that is
    // returned once in the response so the admin can hand it to the user
    const initialPassword = data.password || generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(initialPassword, env.BCRYPT_SALT_ROUNDS);

    const user = await prisma.user.create({
      data: {
        organizationId: orgId,
        name: data.name.trim(),
        email: normalizedEmail,
        passwordHash,
        role: data.role,
        phone: data.phone?.trim() ?? null,
        isActive: true,
      },
      select: userSafeSelect,
    });

    // Create AuditLog
    await prisma.auditLog.create({
      data: {
        organizationId: orgId,
        userId: createdById,
        action: "CREATE",
        entity: "User",
        entityId: user.id,
        afterValues: JSON.stringify({
          name: user.name,
          email: user.email,
          role: user.role,
        }),
      },
    });

    return {
      user,
      initialTemporaryPassword: data.password ? undefined : initialPassword,
    };
  }

  /**
   * Update user details and role within the organization.
   */
  async updateUser(
    orgId: string,
    userId: string,
    data: UpdateUserInput,
    updatedById: string,
    updaterRole: Role
  ) {
    const existing = await prisma.user.findFirst({
      where: {
        id: userId,
        organizationId: orgId,
      },
    });

    if (!existing) {
      throw new NotFoundError("User");
    }

    // Prevent self-deactivation by an admin
    if (userId === updatedById && data.isActive === false) {
      throw new ForbiddenError("You cannot deactivate your own account.");
    }

    assertCanAssignRole(updaterRole, existing.role, data.role);

    if (data.isActive !== undefined && data.isActive !== existing.isActive) {
      assertCanChangeActiveStatus(updaterRole, existing.role);
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.name && { name: data.name.trim() }),
        ...(data.role && { role: data.role }),
        ...(data.phone !== undefined && { phone: data.phone?.trim() ?? null }),
        ...(data.isActive !== undefined && { isActive: data.isActive }),
      },
      select: userSafeSelect,
    });

    // Create AuditLog
    await prisma.auditLog.create({
      data: {
        organizationId: orgId,
        userId: updatedById,
        action: "UPDATE",
        entity: "User",
        entityId: userId,
        beforeValues: JSON.stringify({
          name: existing.name,
          role: existing.role,
          phone: existing.phone,
          isActive: existing.isActive,
        }),
        afterValues: JSON.stringify({
          name: updated.name,
          role: updated.role,
          phone: updated.phone,
          isActive: updated.isActive,
        }),
      },
    });

    return updated;
  }

  /**
   * Soft-delete (deactivate) a user within the organization.
   */
  async deleteUser(
    orgId: string,
    userId: string,
    requestedById: string,
    requesterRole: Role
  ) {
    const existing = await prisma.user.findFirst({
      where: {
        id: userId,
        organizationId: orgId,
      },
    });

    if (!existing) {
      throw new NotFoundError("User");
    }

    if (userId === requestedById) {
      throw new ForbiddenError("You cannot deactivate your own account.");
    }

    assertCanChangeActiveStatus(requesterRole, existing.role);

    const deactivated = await prisma.user.update({
      where: { id: userId },
      data: { isActive: false },
      select: userSafeSelect,
    });

    await prisma.auditLog.create({
      data: {
        organizationId: orgId,
        userId: requestedById,
        action: "DEACTIVATE",
        entity: "User",
        entityId: userId,
      },
    });

    return deactivated;
  }
}

export const userService = new UserService();
