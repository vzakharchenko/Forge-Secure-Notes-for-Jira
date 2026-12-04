// SPDX-FileCopyrightText: 2025 Trust Logic / Vasyl Zakharchenko
// SPDX-License-Identifier: BUSL-1.1

import { publishGlobal, signRealtimeToken } from "@forge/realtime";
import { SHARED_EVENT_NAME } from "../../../shared/Types";
import { RealtimeToken } from "../../../shared/responses";

/**
 * Realtime "notes changed" ping for the panel of one issue. It carries no data: the panel answers
 * it by asking the resolver again, so the resolver decides what each user may see.
 *
 * One signed channel per issue. Forge delivers an event only to a subscription whose token has
 * exactly the same claims as the token the event was published with, so both tokens are built
 * from `issueClaims`, which also ties a token to its issue.
 */
const issueChannel = (issueId: string) => `notes-issue-${issueId}`;
const issueClaims = (issueId: string) => ({ scope: "issue-notes", issueId });

/** Tells the panel of the issue that its notes changed. Never throws. */
export async function publishNotesChanged(issueId?: string | null): Promise<void> {
  if (!issueId) {
    return;
  }
  try {
    const signed = await signRealtimeToken(issueChannel(issueId), issueClaims(issueId), [
      "publish",
    ]);
    if (!signed.token) {
      // eslint-disable-next-line no-console
      console.warn("Could not sign the publish token:", JSON.stringify(signed.errors ?? []));
      return;
    }
    const result = await publishGlobal(
      issueChannel(issueId),
      { type: SHARED_EVENT_NAME },
      { token: signed.token },
    );
    if (result?.errors) {
      // eslint-disable-next-line no-console
      console.warn("Could not notify the issue panel:", JSON.stringify(result.errors));
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn("Could not notify the issue panel:", e);
  }
}

/** A short-lived token that lets the panel of this issue subscribe to its channel (only that). */
export async function signNotesSubscribeToken(issueId: string): Promise<RealtimeToken> {
  const { token, expiresAt, errors } = await signRealtimeToken(
    issueChannel(issueId),
    issueClaims(issueId),
    ["subscribe"],
  );
  if (!token) {
    throw new Error(`Could not create a realtime token: ${JSON.stringify(errors ?? [])}`);
  }
  return { channel: issueChannel(issueId), token, expiresAt };
}
