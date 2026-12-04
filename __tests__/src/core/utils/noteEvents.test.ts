// SPDX-FileCopyrightText: 2025 Trust Logic / Vasyl Zakharchenko
// SPDX-License-Identifier: BUSL-1.1

import { describe, it, expect, vi, beforeEach } from "vitest";
import { publishGlobal, signRealtimeToken } from "@forge/realtime";
import { publishNotesChanged, signNotesSubscribeToken } from "../../../../src/core";
import { SHARED_EVENT_NAME } from "../../../../shared/Types";

vi.mock("@forge/realtime", () => ({
  publishGlobal: vi.fn(),
  signRealtimeToken: vi.fn(),
}));

describe("noteEvents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("publishes on the signed channel of the issue with identical claims", async () => {
    vi.mocked(signRealtimeToken).mockResolvedValue({ token: "t" } as any);
    vi.mocked(publishGlobal).mockResolvedValue({ eventId: "1" } as any);

    await publishNotesChanged("123");

    expect(signRealtimeToken).toHaveBeenCalledWith(
      "notes-issue-123",
      { scope: "issue-notes", issueId: "123" },
      ["publish"],
    );
    expect(publishGlobal).toHaveBeenCalledWith(
      "notes-issue-123",
      { type: SHARED_EVENT_NAME },
      { token: "t" },
    );
  });

  it("uses the same claims for the subscribe token", async () => {
    vi.mocked(signRealtimeToken).mockResolvedValue({ token: "t", expiresAt: 5 } as any);

    const result = await signNotesSubscribeToken("123");

    expect(signRealtimeToken).toHaveBeenCalledWith(
      "notes-issue-123",
      { scope: "issue-notes", issueId: "123" },
      ["subscribe"],
    );
    expect(result).toEqual({ channel: "notes-issue-123", token: "t", expiresAt: 5 });
  });

  it("does nothing without an issue", async () => {
    await publishNotesChanged(null);
    expect(signRealtimeToken).not.toHaveBeenCalled();
    expect(publishGlobal).not.toHaveBeenCalled();
  });

  it("does not publish and does not throw when signing fails", async () => {
    vi.mocked(signRealtimeToken).mockResolvedValue({ errors: [{ message: "x" }] } as any);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(publishNotesChanged("123")).resolves.toBeUndefined();

    expect(publishGlobal).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("does not throw when publishing fails", async () => {
    vi.mocked(signRealtimeToken).mockResolvedValue({ token: "t" } as any);
    vi.mocked(publishGlobal).mockRejectedValue(new Error("down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(publishNotesChanged("123")).resolves.toBeUndefined();
    warn.mockRestore();
  });

  it("throws when the subscribe token cannot be signed", async () => {
    vi.mocked(signRealtimeToken).mockResolvedValue({ errors: [{ message: "x" }] } as any);
    await expect(signNotesSubscribeToken("123")).rejects.toThrow(
      "Could not create a realtime token",
    );
  });
});
