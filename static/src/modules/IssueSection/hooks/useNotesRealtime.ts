// SPDX-FileCopyrightText: 2025 Trust Logic / Vasyl Zakharchenko
// SPDX-License-Identifier: BUSL-1.1

// libs
import { useEffect, useRef } from "react";
import { realtime } from "@forge/bridge";

// api
import { invokeBody } from "@src/api/invokeBody";

// models
import { ResolverNames } from "@shared/ResolverNames";
import { RealtimeToken } from "@shared/responses";
import { SHARED_EVENT_NAME } from "@shared/Types";

const REFRESH_BEFORE_EXPIRY_MS = 60_000;
const MIN_RENEW_MS = 30_000;

/** Sent by Forge when the subscription is ready: a plain string, not an event of ours. */
const SUBSCRIPTION_STARTED = "SUBSCRIPTION_STARTED";

/** Token expiry as epoch milliseconds (accepts seconds, milliseconds or an ISO string). */
const expiryMs = (expiresAt: string | number): number => {
  const value = typeof expiresAt === "number" ? expiresAt : Date.parse(expiresAt);
  if (!Number.isFinite(value)) return Date.now() + 10 * 60_000;
  return value < 1e12 ? value * 1000 : value;
};

const isNotesChangedEvent = (payload: unknown): boolean => {
  let data = payload;
  if (typeof payload === "string") {
    try {
      data = JSON.parse(payload);
    } catch {
      return false;
    }
  }
  return (
    typeof data === "object" &&
    data !== null &&
    (data as { type?: unknown }).type === SHARED_EVENT_NAME
  );
};

/**
 * Calls `onChange` when the notes of the current issue change. The channel is signed: the token
 * comes from a resolver that ties it to this issue, and is renewed before it expires. Without a
 * token the panel simply does not update live.
 */
export const useNotesRealtime = (onChange: () => void) => {
  const handler = useRef(onChange);
  useEffect(() => {
    handler.current = onChange;
  }, [onChange]);

  useEffect(() => {
    let cancelled = false;
    let subscription: { unsubscribe: () => Promise<void> } | undefined;
    let renewTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = async () => {
      try {
        const response = await invokeBody<RealtimeToken>(ResolverNames.REALTIME_TOKEN);
        if (cancelled || response.isError || !response.token) return;
        const next = await realtime.subscribeGlobal(
          response.channel,
          (payload, subscriptionError) => {
            if (subscriptionError || payload === SUBSCRIPTION_STARTED) return;
            if (isNotesChangedEvent(payload)) handler.current();
          },
          { token: response.token },
        );
        if (cancelled) {
          void next.unsubscribe();
          return;
        }
        subscription = next;
        const wait = Math.max(
          MIN_RENEW_MS,
          expiryMs(response.expiresAt) - Date.now() - REFRESH_BEFORE_EXPIRY_MS,
        );
        renewTimer = setTimeout(async () => {
          await subscription?.unsubscribe();
          subscription = undefined;
          if (!cancelled) void connect();
        }, wait);
      } catch (e) {
        // eslint-disable-next-line no-console
        console.error("The realtime subscription failed:", e);
      }
    };
    void connect();

    return () => {
      cancelled = true;
      if (renewTimer) clearTimeout(renewTimer);
      void subscription?.unsubscribe();
    };
  }, []);
};
