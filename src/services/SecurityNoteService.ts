// SPDX-FileCopyrightText: 2025 Trust Logic / Vasyl Zakharchenko
// SPDX-License-Identifier: BUSL-1.1

import { SecurityNoteStatus, SHARED_EVENT_NAME } from "../../shared/Types";
import { getAppContext, withAppContext } from "../controllers";
import { NewSecurityNote } from "../../shared/dto";
import { InferInsertModel, InferSelectModel } from "drizzle-orm";
import {
  calculateSaltHash,
  verifyHashConstantTime,
  sendExpirationNotification,
  sendIssueNotification,
  sendNoteDeletedNotification,
  isIssueContext,
  IssueContext,
} from "../core";
import { v4 } from "uuid";
import {
  SecurityNoteData,
  ProjectInfo,
  ProjectIssue,
  OpenSecurityNote,
  UserViewInfoType,
  ViewMySecurityNotes,
} from "../../shared/responses";
import { publishGlobal } from "@forge/realtime";
import { inject, injectable } from "inversify";
import { FORGE_INJECTION_TOKENS } from "../constants";
import { CurrentUser, JiraUserService } from "../jira";
import { SecurityNoteRepository, securityNotes } from "../database";
import { BootstrapService } from "./BootstrapService";
import { SecurityStorage } from "../storage";

const MAX_CUSTOM_EXPIRY_MONTHS = 3;

@injectable()
export class SecurityNoteService {
  constructor(
    @inject(FORGE_INJECTION_TOKENS.JiraUserService)
    private readonly jiraUserService: JiraUserService,
    @inject(FORGE_INJECTION_TOKENS.SecurityNoteRepository)
    private readonly securityNoteRepository: SecurityNoteRepository,
    @inject(FORGE_INJECTION_TOKENS.BootstrapService)
    private readonly bootstrapService: BootstrapService,
    @inject(FORGE_INJECTION_TOKENS.SecurityStorage)
    private readonly securityStorage: SecurityStorage,
  ) {}

  private mapSecurityNotesToView(
    securityDbNotes: (InferSelectModel<typeof securityNotes> & {
      count: number;
    })[],
    defaults?: {
      issueId?: string;
      issueKey?: string;
      projectId?: string;
      projectKey?: string;
    },
  ): ViewMySecurityNotes[] {
    if (!securityDbNotes || securityDbNotes.length === 0) {
      return [];
    }
    return securityDbNotes.map((sn) => ({
      id: sn.id,
      createdBy: {
        displayName: sn.createdUserName,
        accountId: sn.createdBy,
        avatarUrl: sn.createdAvatarUrl,
      },
      targetUser: {
        displayName: sn.targetUserName,
        accountId: sn.targetUserId,
        avatarUrl: sn.targetAvatarUrl,
      },
      viewTimeOut: "5mins",
      status: sn.status as SecurityNoteStatus,
      expiration: sn.expiryDate,
      issueId: sn.issueId ?? defaults?.issueId ?? undefined,
      issueKey: sn.issueKey ?? defaults?.issueKey ?? undefined,
      projectId: sn.projectId ?? defaults?.projectId ?? undefined,
      projectKey: sn.projectKey ?? defaults?.projectKey ?? undefined,
      createdAt: sn.createdAt,
      viewedAt: sn.viewedAt ?? undefined,
      deletedAt: sn.deletedAt ?? undefined,
      expiry: sn.expiry,
      description: sn.description,
      senderKeyId: sn.senderKeyId ?? undefined,
      count: sn.count,
    }));
  }
  @withAppContext()
  async getSecurityNoteByIssue(
    issueIdOrKey: string,
    limit: number,
    offset: number,
  ): Promise<ViewMySecurityNotes[]> {
    const context = getAppContext()!;
    let isAdmin = await this.bootstrapService.isAdmin();
    const securityDbNotes = await this.securityNoteRepository.getAllSecurityNotesByIssue(
      issueIdOrKey,
      limit,
      offset,
      isAdmin ? null : context.accountId,
    );
    return this.mapSecurityNotesToView(securityDbNotes);
  }
  @withAppContext()
  async getSecurityNoteByProject(
    projectIdOrKey: string,
    limit: number,
    offset: number,
  ): Promise<ViewMySecurityNotes[]> {
    const context = getAppContext()!;
    let isAdmin = await this.bootstrapService.isAdmin();
    const securityDbNotes = await this.securityNoteRepository.getAllSecurityNotesByProject(
      projectIdOrKey,
      limit,
      offset,
      isAdmin ? null : context.accountId,
    );
    return this.mapSecurityNotesToView(securityDbNotes);
  }

  @withAppContext()
  async getIssuesAndProjects(): Promise<ProjectIssue> {
    const context = getAppContext()!;
    const isAdmin = await this.bootstrapService.isAdmin();
    return {
      result: (await this.securityNoteRepository.getIssuesAndProjects(
        isAdmin ? null : context.accountId,
      )) as ProjectInfo[],
    };
  }
  @withAppContext()
  async getSecurityNoteByAccountId(
    accountId: string,
    limit: number,
    offset: number,
  ): Promise<ViewMySecurityNotes[]> {
    const context = getAppContext()!;
    if (!(await this.bootstrapService.isAdmin()) && context.accountId !== accountId) {
      return [];
    }
    const securityDbNotes = await this.securityNoteRepository.getAllSecurityNotesByAccountId(
      accountId,
      limit,
      offset,
    );
    return this.mapSecurityNotesToView(securityDbNotes);
  }

  async getSecurityNoteUsers(): Promise<UserViewInfoType[]> {
    if (!(await this.bootstrapService.isAdmin())) {
      return [];
    }
    return this.securityNoteRepository.getSecurityNoteUsers();
  }

  async expireSecurityNotes(): Promise<void> {
    const notes = await this.securityNoteRepository.getAllExpiredNotes();
    if (notes?.length) {
      for (const note of notes) {
        await this.securityStorage.deletePayload(note.id);
        try {
          if (note.issueKey) {
            await sendExpirationNotification({
              issueKey: note.issueKey,
              recipientAccountId: note.targetUserId,
              displayName: note.createdUserName,
            });
          }
        } catch (e) {
          // eslint-disable-next-line no-console
          console.error(e);
        }
      }
      await this.securityNoteRepository.expireSecurityNote(notes.map((n) => n.id));
    }
  }

  @withAppContext()
  async getSecuredData(securityNoteId: string, key: string): Promise<SecurityNoteData | undefined> {
    const accountId = getAppContext()!.accountId;
    const sn = await this.securityNoteRepository.getSecurityNode(securityNoteId);

    // Security: Always perform hash calculation to prevent timing attacks
    // that could reveal whether a note exists or not.
    // If note doesn't exist or user is not authorized, we still calculate
    // a hash with a dummy value to maintain consistent response time.
    const targetAccountId = sn?.targetUserId ?? accountId;
    const calculatedHash = await calculateSaltHash(key, targetAccountId);

    // Security: Use consistent error handling that doesn't reveal note existence.
    // All error paths return undefined, which will be converted to PERMISSION_ERROR_OBJECT
    // in the controller with a generic error message.
    if (sn?.targetUserId !== accountId) {
      // Perform hash verification even if note doesn't exist or user is unauthorized
      // to prevent timing attacks. Use a dummy hash that will always fail.
      const dummyHash = "0".repeat(64); // 32 bytes = 64 hex chars
      try {
        verifyHashConstantTime(
          dummyHash,
          calculatedHash,
          "Invalid security note or decryption key.",
        );
      } catch {
        // Expected to always fail - this is intentional to maintain consistent timing
      }
      return undefined;
    }

    const errorMessage =
      "Invalid security note or decryption key. Please verify the link and key, or contact the note creator if you believe this is an error.";
    verifyHashConstantTime(sn.encryptionKeyHash, calculatedHash, errorMessage);

    const encryptedData = await this.securityStorage.getPayload(securityNoteId);
    if (!encryptedData) {
      // eslint-disable-next-line no-console
      console.error("Encrypted payload not found in storage");
      await this.securityNoteRepository.deleteSecurityNote(securityNoteId);
      return undefined;
    }

    await this.securityStorage.deletePayload(securityNoteId);
    await this.securityNoteRepository.viewSecurityNote(securityNoteId);
    await publishGlobal(SHARED_EVENT_NAME, sn.issueId ?? "");
    return {
      id: sn.id,
      iv: sn.iv,
      salt: sn.salt,
      encryptedData: encryptedData,
      viewTimeOut: 300,
      expiry: sn.expiry,
    };
  }

  @withAppContext()
  async isValidLink(securityNoteId: string): Promise<OpenSecurityNote> {
    const accountId = getAppContext()?.accountId;
    if (!accountId) {
      // Security: Return same structure regardless of auth state to prevent information disclosure
      return { valid: false };
    }

    const sn = await this.securityNoteRepository.getSecurityNode(securityNoteId);
    if (!sn) {
      // Security: Return same structure whether note exists or not to prevent information disclosure
      return { valid: false };
    }

    const isValid = sn.targetUserId === accountId;

    // Security: Only return sourceAccountId if link is valid and user is authorized.
    // This prevents leaking information about note existence to unauthorized users.
    return {
      valid: isValid,
      sourceAccountId: isValid
        ? await calculateSaltHash(sn.description ?? sn.createdBy, sn.createdBy)
        : undefined,
    };
  }

  addHours(date: Date, hours: number): Date {
    return new Date(date.getTime() + hours * 60 * 60 * 1000);
  }

  getExpire(expire: string): Date {
    switch (expire) {
      case "1h": {
        return this.addHours(new Date(), 1);
      }
      case "1d": {
        return this.addHours(new Date(), 24);
      }
      case "7d": {
        return this.addHours(new Date(), 24 * 7);
      }
      default: {
        return this.addHours(new Date(), 24 * 10);
      }
    }
  }

  @withAppContext()
  async getMySecurityNoteIssue(): Promise<ViewMySecurityNotes[]> {
    const { accountId, context } = getAppContext()!;
    if (!isIssueContext(context)) {
      throw new Error("expected Issue context");
    }

    const issueContext = context;
    const { key, id } = issueContext.extension.issue;
    const securityDbNotes = await this.securityNoteRepository.getAllMySecurityNotes(key, accountId);
    return this.mapSecurityNotesToView(securityDbNotes, {
      issueId: id,
      issueKey: key,
      projectId: issueContext.extension.project?.id,
      projectKey: issueContext.extension.project?.key,
    });
  }

  private setCreatorInfo(
    data: Partial<InferInsertModel<typeof securityNotes>>,
    currentUser: CurrentUser,
    accountId: string,
  ): void {
    data.createdBy = accountId;
    if (currentUser) {
      data.createdUserName = currentUser.displayName;
      data.createdAvatarUrl = currentUser.avatarUrls["32x32"];
      data.createdEmail = currentUser.emailAddress ?? "";
    } else {
      data.createdUserName = accountId;
      data.createdAvatarUrl = "";
      data.createdEmail = "";
    }
  }

  private async setTargetUserInfo(
    data: Partial<InferInsertModel<typeof securityNotes>>,
  ): Promise<void> {
    const targetUserId = String(data.targetUserId);
    const targetUserInfo = await this.jiraUserService.getUserById(targetUserId);
    if (targetUserInfo) {
      data.targetUserName = targetUserInfo.displayName;
      data.targetAvatarUrl = targetUserInfo.avatarUrls["32x32"];
      data.targetEmail = targetUserInfo.emailAddress ?? "";
    } else {
      data.targetAvatarUrl = "";
      data.targetEmail = "";
    }
  }

  private calculateExpiryDate(isCustomExpiry: number, expiry: string): Date {
    if (Number(isCustomExpiry) <= 0) {
      return this.getExpire(String(expiry));
    }
    const date = new Date(String(expiry));
    const now = new Date();
    const max = new Date(now);
    max.setMonth(max.getMonth() + MAX_CUSTOM_EXPIRY_MONTHS);
    if (Number.isNaN(date.getTime()) || date <= now) {
      throw new Error("Invalid expiry date.");
    }
    if (date > max) {
      throw new Error(`Expiry date cannot be more than ${MAX_CUSTOM_EXPIRY_MONTHS} months ahead.`);
    }
    return date;
  }

  private buildNoteLink(context: IssueContext, noteId: string): string {
    if (context.customerRequest) {
      return context.customerRequest._links.web;
    }
    const appUrlParts = context.localId.split("/");
    const appUrl = `${appUrlParts[1]}/${appUrlParts[2]}/view/${noteId}`;
    return `${context.siteUrl}/jira/apps/${appUrl}`;
  }

  private async sendNotificationSafely(
    issueKey: string,
    recipientAccountId: string,
    displayName: string,
    noteLink: string,
    expiryDate: Date,
  ): Promise<void> {
    try {
      await sendIssueNotification({
        issueKey,
        recipientAccountId,
        displayName,
        noteLink,
        expiryDate,
      });
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error(e);
    }
  }

  private async buildSecurityNoteData(
    targetUser: { accountId: string; userName: string },
    securityNote: NewSecurityNote,
    context: IssueContext,
    currentUser: any,
    accountId: string,
  ): Promise<Partial<InferInsertModel<typeof securityNotes>>> {
    const data: Partial<InferInsertModel<typeof securityNotes>> = {
      issueKey: context.extension.issue.key,
      issueId: context.extension.issue.id,
      projectId: context.extension.project?.id,
      projectKey: context.extension.project?.key,
      targetUserId: targetUser.accountId,
      targetUserName: targetUser.userName,
      encryptionKeyHash: await calculateSaltHash(
        securityNote.encryptionKeyHash,
        targetUser.accountId,
      ),
      iv: securityNote.iv,
      salt: securityNote.salt,
      isCustomExpiry: securityNote.isCustomExpiry ? 1 : 0,
      expiry: securityNote.expiry,
      description: securityNote.description,
      senderKeyId: securityNote.senderKeyId,
      createdAt: new Date(),
      status: "NEW",
      id: v4(),
    };

    this.setCreatorInfo(data, currentUser, accountId);
    await this.setTargetUserInfo(data);
    data.expiryDate = this.calculateExpiryDate(
      data.isCustomExpiry as number,
      data.expiry as string,
    );

    return data;
  }

  @withAppContext()
  async createSecurityNote(securityNote: NewSecurityNote): Promise<void> {
    const appContext = getAppContext()!;
    const accountId = appContext.accountId;
    const context = appContext.context as IssueContext;
    const currentUser = await this.jiraUserService.getCurrentUser();

    const datas = await Promise.all(
      securityNote.targetUsers.map((targetUser) =>
        this.buildSecurityNoteData(targetUser, securityNote, context, currentUser, accountId),
      ),
    );

    await this.securityNoteRepository.createSecurityNote(
      datas as Partial<InferInsertModel<typeof securityNotes>>[],
    );

    await Promise.all(
      datas.map(async (data) => {
        await this.securityStorage.savePayload(String(data.id), securityNote.encryptedPayload);
        const noteLink = this.buildNoteLink(context, String(data.id));
        await this.sendNotificationSafely(
          context.extension.issue.key,
          String(data.targetUserId),
          currentUser?.displayName ?? accountId,
          noteLink,
          data.expiryDate as Date,
        );
      }),
    );
  }

  @withAppContext()
  async deleteSecurityNote(securityNoteId: string): Promise<void> {
    const appContext = getAppContext()!;
    const accountId = appContext.accountId;
    const sn = await this.securityNoteRepository.getSecurityNode(securityNoteId);
    if (sn?.createdBy === accountId) {
      await this.securityStorage.deletePayload(securityNoteId);
      await this.securityNoteRepository.deleteSecurityNote(securityNoteId);
      try {
        await sendNoteDeletedNotification({
          issueKey: sn.issueKey ?? "",
          recipientAccountId: sn.targetUserId,
          displayName: sn.createdUserName,
        });
      } catch (e) {
        // eslint-disable-next-line no-console
        console.error(e);
      }
    }
  }
}
