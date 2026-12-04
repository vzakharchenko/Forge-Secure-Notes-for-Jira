// SPDX-FileCopyrightText: 2025 Trust Logic / Vasyl Zakharchenko
// SPDX-License-Identifier: BUSL-1.1

import {
  resolver,
  exceptionHandler,
  validBodyHandler,
  isIssueContext,
  publishNotesChanged,
} from "../../core";
import { SecurityNoteService } from "../../services";
import { ActualResolver } from "..";
import { ResolverNames } from "../../../shared/ResolverNames";
import { NewSecurityNote } from "../../../shared/dto";
import { Request } from "@forge/resolver";
import { AuditUser } from "../../../shared/responses";
import { getAppContext } from "../../controllers";
import { inject, injectable } from "inversify";
import { FORGE_INJECTION_TOKENS } from "../../constants";

@injectable()
@resolver
export class CreateSecurityNoteController extends ActualResolver<AuditUser> {
  constructor(
    @inject(FORGE_INJECTION_TOKENS.SecurityNoteService)
    private readonly securityNoteService: SecurityNoteService,
  ) {
    super();
  }

  functionName(): string {
    return ResolverNames.CREATE_SECURITY_NOTE;
  }

  @exceptionHandler()
  @validBodyHandler(NewSecurityNote)
  async response(req: Request<NewSecurityNote>): Promise<AuditUser> {
    const { context } = getAppContext()!;
    if (!isIssueContext(context)) {
      throw new Error("expected Issue context");
    }
    const issueId = context.extension.issue.id;
    const payload: NewSecurityNote = req.payload;
    await this.securityNoteService.createSecurityNote(payload);
    await publishNotesChanged(issueId);
    return { result: await this.securityNoteService.getMySecurityNoteIssue() };
  }
}
