// SPDX-FileCopyrightText: 2025 Trust Logic / Vasyl Zakharchenko
// SPDX-License-Identifier: BUSL-1.1

import { describe, it, expect, vi, beforeEach } from "vitest";
import { signRealtimeToken } from "@forge/realtime";
import { RealtimeTokenController } from "../../../../src/controllers";
import * as controllers from "../../../../src/controllers";
import { ResolverNames } from "../../../../shared/ResolverNames";

vi.mock("@forge/realtime", () => ({
  publishGlobal: vi.fn(),
  signRealtimeToken: vi.fn(),
}));

describe("RealtimeTokenController", () => {
  let controller: RealtimeTokenController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new RealtimeTokenController();
  });

  it("should expose the realtimeToken function name", () => {
    expect(controller.functionName()).toBe(ResolverNames.REALTIME_TOKEN);
  });

  it("should sign a subscribe token for the issue of the Forge context", async () => {
    vi.spyOn(controllers, "getAppContext").mockReturnValue({
      accountId: "user-123",
      context: { extension: { issue: { id: "issue-123", key: "TEST-1" } } },
    } as any);
    vi.mocked(signRealtimeToken).mockResolvedValue({
      token: "signed-token",
      expiresAt: 123,
    } as any);

    const result = await controller.response();

    expect(signRealtimeToken).toHaveBeenCalledWith(
      "notes-issue-issue-123",
      { scope: "issue-notes", issueId: "issue-123" },
      ["subscribe"],
    );
    expect(result).toEqual({
      channel: "notes-issue-issue-123",
      token: "signed-token",
      expiresAt: 123,
    });
  });

  it("should return an error outside of an issue context", async () => {
    vi.spyOn(controllers, "getAppContext").mockReturnValue({
      accountId: "user-123",
      context: { extension: {} },
    } as any);

    const result = await controller.response();

    expect(result).toMatchObject({ isError: true });
    expect(signRealtimeToken).not.toHaveBeenCalled();
  });

  it("should return an error when the token cannot be signed", async () => {
    vi.spyOn(controllers, "getAppContext").mockReturnValue({
      accountId: "user-123",
      context: { extension: { issue: { id: "issue-123", key: "TEST-1" } } },
    } as any);
    vi.mocked(signRealtimeToken).mockResolvedValue({ errors: [{ message: "denied" }] } as any);

    const result = await controller.response();

    expect(result).toMatchObject({ isError: true });
  });
});
