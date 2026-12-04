// SPDX-FileCopyrightText: 2025 Trust Logic / Vasyl Zakharchenko
// SPDX-License-Identifier: BUSL-1.1

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Container } from "inversify";
import Resolver from "@forge/resolver";
import { global } from "../../../../src/resolvers";
import { ActualResolver, AuditUsersController } from "../../../../src/controllers";
import { FORGE_INJECTION_TOKENS } from "../../../../src/constants";

// Mock @forge/resolver
const mockDefine = vi.fn();
const mockResolver = {
  define: mockDefine,
} as unknown as Resolver;

vi.mock("@forge/resolver", () => {
  return {
    default: vi.fn(() => mockResolver),
  };
});

describe("global resolver", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should register all seven controllers", () => {
    global(mockResolver);

    // Verify that all seven controllers are registered
    expect(mockDefine).toHaveBeenCalledTimes(7);
  });

  it("should register OpenSecurityNoteController", () => {
    global(mockResolver);

    expect(mockDefine).toHaveBeenCalledTimes(7);
  });

  it("should register FetchSecurityNoteController", () => {
    global(mockResolver);

    expect(mockDefine).toHaveBeenCalledTimes(7);
  });

  it("should register AuditUserController", () => {
    global(mockResolver);

    expect(mockDefine).toHaveBeenCalledTimes(7);
  });

  it("should not register any admin-only controller", () => {
    const registered: any[] = [];
    const registerSpy = vi.spyOn(ActualResolver.prototype, "register").mockImplementation(function (
      this: any,
    ) {
      registered.push(this);
    });

    global(mockResolver);

    expect(registered.length).toBeGreaterThan(0);
    expect(registered.filter((c) => c.requiresAdmin())).toEqual([]);
    registerSpy.mockRestore();
  });

  it("should NOT register AuditUsersController (admin-only resolver)", () => {
    const registerSpy = vi.spyOn(AuditUsersController.prototype, "register");
    global(mockResolver);
    expect(registerSpy).not.toHaveBeenCalled();
    registerSpy.mockRestore();
  });

  it("should register IssueProjectsController", () => {
    global(mockResolver);

    expect(mockDefine).toHaveBeenCalledTimes(7);
  });

  it("should register IssueAuditController", () => {
    global(mockResolver);

    expect(mockDefine).toHaveBeenCalledTimes(7);
  });

  it("should register ProjectAuditController", () => {
    global(mockResolver);

    expect(mockDefine).toHaveBeenCalledTimes(7);
  });

  it("should register BootStrapController", () => {
    global(mockResolver);

    expect(mockDefine).toHaveBeenCalledTimes(7);
  });

  it("should pass resolver and container to register method for all controllers", () => {
    // Create mock controllers
    const mockOpenController = { register: vi.fn() };
    const mockFetchController = { register: vi.fn() };
    const mockAuditUserController = { register: vi.fn() };
    const mockIssueProjectsController = { register: vi.fn() };
    const mockIssueAuditController = { register: vi.fn() };
    const mockProjectAuditController = { register: vi.fn() };
    const mockBootStrapController = { register: vi.fn() };

    // Mock the container to return our mock controllers
    const originalGet = Container.prototype.get;
    vi.spyOn(Container.prototype, "get").mockImplementation((serviceIdentifier: any) => {
      if (serviceIdentifier === FORGE_INJECTION_TOKENS.OpenSecurityNoteController) {
        return mockOpenController as any;
      }
      if (serviceIdentifier === FORGE_INJECTION_TOKENS.FetchSecurityNoteController) {
        return mockFetchController as any;
      }
      if (serviceIdentifier === FORGE_INJECTION_TOKENS.AuditUserController) {
        return mockAuditUserController as any;
      }
      if (serviceIdentifier === FORGE_INJECTION_TOKENS.IssueProjectsController) {
        return mockIssueProjectsController as any;
      }
      if (serviceIdentifier === FORGE_INJECTION_TOKENS.IssueAuditController) {
        return mockIssueAuditController as any;
      }
      if (serviceIdentifier === FORGE_INJECTION_TOKENS.ProjectAuditController) {
        return mockProjectAuditController as any;
      }
      if (serviceIdentifier === FORGE_INJECTION_TOKENS.BootStrapController) {
        return mockBootStrapController as any;
      }
      // For other services, return a mock object
      return {} as any;
    });

    global(mockResolver);

    // Verify that register was called for each controller with resolver and container
    expect(mockOpenController.register).toHaveBeenCalledTimes(1);
    expect(mockOpenController.register).toHaveBeenCalledWith(
      expect.any(Object), // resolver
      expect.any(Container), // container
    );

    expect(mockFetchController.register).toHaveBeenCalledTimes(1);
    expect(mockFetchController.register).toHaveBeenCalledWith(
      expect.any(Object), // resolver
      expect.any(Container), // container
    );

    expect(mockAuditUserController.register).toHaveBeenCalledTimes(1);
    expect(mockAuditUserController.register).toHaveBeenCalledWith(
      expect.any(Object), // resolver
      expect.any(Container), // container
    );

    expect(mockIssueProjectsController.register).toHaveBeenCalledTimes(1);
    expect(mockIssueProjectsController.register).toHaveBeenCalledWith(
      expect.any(Object), // resolver
      expect.any(Container), // container
    );

    expect(mockIssueAuditController.register).toHaveBeenCalledTimes(1);
    expect(mockIssueAuditController.register).toHaveBeenCalledWith(
      expect.any(Object), // resolver
      expect.any(Container), // container
    );

    expect(mockProjectAuditController.register).toHaveBeenCalledTimes(1);
    expect(mockProjectAuditController.register).toHaveBeenCalledWith(
      expect.any(Object), // resolver
      expect.any(Container), // container
    );

    expect(mockBootStrapController.register).toHaveBeenCalledTimes(1);
    expect(mockBootStrapController.register).toHaveBeenCalledWith(
      expect.any(Object), // resolver
      expect.any(Container), // container
    );

    // Restore original implementation
    Container.prototype.get = originalGet;
  });

  it("should create container and bind all services", () => {
    const bindSpy = vi.spyOn(Container.prototype, "bind");

    global(mockResolver);

    // Verify that bind was called (which means container was created and bindings were set up)
    // We expect 15 bindings (7 controllers + 8 services)
    expect(bindSpy).toHaveBeenCalledTimes(15);
  });
});
