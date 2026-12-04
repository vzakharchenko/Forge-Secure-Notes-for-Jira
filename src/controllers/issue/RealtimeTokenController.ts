// SPDX-FileCopyrightText: 2025 Trust Logic / Vasyl Zakharchenko
// SPDX-License-Identifier: BUSL-1.1

import { resolver, exceptionHandler, isIssueContext, signNotesSubscribeToken } from "../../core";
import { ActualResolver, getAppContext } from "..";
import { ResolverNames } from "../../../shared/ResolverNames";
import { RealtimeToken } from "../../../shared/responses";
import { injectable } from "inversify";

/**
 * Gives the issue panel a token for the realtime channel of the issue it is open on. The issue
 * comes from the Forge context, never from the request, so a token cannot be asked for another one.
 */
@injectable()
@resolver
export class RealtimeTokenController extends ActualResolver<RealtimeToken> {
  functionName(): string {
    return ResolverNames.REALTIME_TOKEN;
  }

  @exceptionHandler()
  async response(): Promise<RealtimeToken> {
    const { context } = getAppContext()!;
    if (!isIssueContext(context)) {
      throw new Error("expected Issue context");
    }
    return await signNotesSubscribeToken(context.extension.issue.id);
  }
}
