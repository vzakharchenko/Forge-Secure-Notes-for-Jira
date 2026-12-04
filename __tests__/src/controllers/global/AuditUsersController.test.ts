// SPDX-FileCopyrightText: 2025 Trust Logic / Vasyl Zakharchenko
// SPDX-License-Identifier: BUSL-1.1

import { describe, it, expect, vi, beforeEach } from "vitest";
import { AuditUsersController } from "../../../../src/controllers";
import {
  SecurityNoteService,
  ContextService,
  KVSSchemaMigrationService,
  AnalyticService,
  BootstrapService,
} from "../../../../src/services";
import { FORGE_SQL_ORM } from "../../../../src/database";
import { FORGE_INJECTION_TOKENS } from "../../../../src/constants";
import { Container } from "inversify";
import Resolver, { Request } from "@forge/resolver";
import { ResolverNames } from "../../../../shared/ResolverNames";
import { AuditUsers } from "../../../../shared/responses";

vi.mock("../../../../src/database/DbUtils", () => ({
  FORGE_SQL_ORM: { executeWithMetadata: vi.fn() },
}));

describe("AuditUsersController", () => {
  let controller: AuditUsersController;
  let mockSecurityNoteService: SecurityNoteService;

  beforeEach(() => {
    mockSecurityNoteService = {
      getSecurityNoteUsers: vi.fn(),
    } as unknown as SecurityNoteService;
    controller = new AuditUsersController(mockSecurityNoteService);
    vi.clearAllMocks();
  });

  describe("functionName", () => {
    it("should return correct resolver name", () => {
      expect(controller.functionName()).toBe(ResolverNames.AUDIT_USERS_ALL);
    });
  });

  describe("requiresAdmin", () => {
    it("should be restricted to administrators", () => {
      expect((controller as any).requiresAdmin()).toBe(true);
    });
  });

  describe("response", () => {
    it("should call getSecurityNoteUsers and return result", async () => {
      const mockResult: AuditUsers = {
        result: [{ accountId: "user-123", displayName: "Test User", avatarUrl: "url" }],
      };
      vi.mocked(mockSecurityNoteService.getSecurityNoteUsers).mockResolvedValue(mockResult.result);

      const result = await controller.response();

      expect(result).toEqual(mockResult);
      expect(mockSecurityNoteService.getSecurityNoteUsers).toHaveBeenCalledTimes(1);
    });
  });

  describe("registered resolver (end to end through ActualResolver)", () => {
    const setup = (isAdmin: boolean) => {
      const container = new Container();
      const bootstrap = { isAdmin: vi.fn().mockResolvedValue(isAdmin) };
      container.bind(FORGE_INJECTION_TOKENS.ContextService).toConstantValue({
        getContext: vi.fn().mockReturnValue({ cloudId: "c" }),
      } as unknown as ContextService);
      container.bind(FORGE_INJECTION_TOKENS.KVSSchemaMigrationService).toConstantValue({
        isLatestVersion: vi.fn().mockResolvedValue(true),
      } as unknown as KVSSchemaMigrationService);
      container
        .bind(FORGE_INJECTION_TOKENS.AnalyticService)
        .toConstantValue({ sendAnalytics: vi.fn() } as unknown as AnalyticService);
      container
        .bind(FORGE_INJECTION_TOKENS.BootstrapService)
        .toConstantValue(bootstrap as unknown as BootstrapService);
      vi.mocked(FORGE_SQL_ORM.executeWithMetadata).mockImplementation((async (fn: any, cb: any) => {
        const r = await fn();
        await cb(1, 1, vi.fn());
        return r;
      }) as any);
      const define = vi.fn();
      controller.register({ define } as unknown as Resolver, container);
      return define.mock.calls[0][1] as (req: Request) => Promise<unknown>;
    };
    const req = { context: { accountId: "user-1", cloudId: "c" }, payload: {} } as Request;

    it("denies a non-admin and never queries site-wide users", async () => {
      const handler = setup(false);
      const result = await handler(req);
      expect(result).toMatchObject({ isError: true, errorType: "NO_PERMISSION" });
      expect(mockSecurityNoteService.getSecurityNoteUsers).not.toHaveBeenCalled();
    });

    it("returns the user list for an admin", async () => {
      const users = [{ accountId: "u", displayName: "U", avatarUrl: "a" }];
      vi.mocked(mockSecurityNoteService.getSecurityNoteUsers).mockResolvedValue(users);
      const handler = setup(true);
      expect(await handler(req)).toEqual({ result: users });
    });
  });
});
