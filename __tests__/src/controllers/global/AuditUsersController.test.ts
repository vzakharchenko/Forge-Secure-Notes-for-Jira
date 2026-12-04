// SPDX-FileCopyrightText: 2025 Trust Logic / Vasyl Zakharchenko
// SPDX-License-Identifier: BUSL-1.1

import { describe, it, expect, vi, beforeEach } from "vitest";
import { AuditUsersController } from "../../../../src/controllers";
import { BootstrapService, SecurityNoteService } from "../../../../src/services";
import { ResolverNames } from "../../../../shared/ResolverNames";
import { AuditUsers } from "../../../../shared/responses";

describe("AuditUsersController", () => {
  let controller: AuditUsersController;
  let mockSecurityNoteService: SecurityNoteService;
  let mockBootstrapService: BootstrapService;

  beforeEach(() => {
    mockSecurityNoteService = {
      getSecurityNoteUsers: vi.fn(),
    } as unknown as SecurityNoteService;
    mockBootstrapService = { isAdmin: vi.fn() } as unknown as BootstrapService;
    controller = new AuditUsersController(mockSecurityNoteService, mockBootstrapService);
    vi.clearAllMocks();
  });

  describe("functionName", () => {
    it("should return correct resolver name", () => {
      expect(controller.functionName()).toBe(ResolverNames.AUDIT_USERS_ALL);
    });
  });

  describe("response", () => {
    it("should call getSecurityNoteUsers and return result for admin", async () => {
      vi.mocked(mockBootstrapService.isAdmin).mockResolvedValue(true);
      const mockResult: AuditUsers = {
        result: [{ accountId: "user-123", displayName: "Test User", avatarUrl: "url" }],
      };
      vi.mocked(mockSecurityNoteService.getSecurityNoteUsers).mockResolvedValue(mockResult.result);

      const result = await controller.response();

      expect(result).toEqual(mockResult);
      expect(mockSecurityNoteService.getSecurityNoteUsers).toHaveBeenCalledTimes(1);
    });

    it("should return NO_PERMISSION and not query for non-admin", async () => {
      vi.mocked(mockBootstrapService.isAdmin).mockResolvedValue(false);

      const result = await controller.response();

      expect(result).toMatchObject({ isError: true, errorType: "NO_PERMISSION", result: [] });
      expect(mockSecurityNoteService.getSecurityNoteUsers).not.toHaveBeenCalled();
    });
  });
});
