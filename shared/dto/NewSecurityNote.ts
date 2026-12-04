// SPDX-FileCopyrightText: 2025 Trust Logic / Vasyl Zakharchenko
// SPDX-License-Identifier: BUSL-1.1

import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsUUID,
  Length,
} from "class-validator";

export class NewSecurityNote {
  @ArrayNotEmpty()
  @ArrayMaxSize(5)
  @IsArray()
  targetUsers!: { accountId: string; userName: string }[];
  @Length(2, 24)
  @IsNotEmpty()
  expiry!: string;
  isCustomExpiry?: boolean;
  @Length(3, 255)
  @IsNotEmpty()
  encryptionKeyHash!: string;
  @IsNotEmpty()
  encryptedPayload!: string;
  @Length(3, 255)
  @IsNotEmpty()
  iv!: string;
  @Length(3, 255)
  @IsNotEmpty()
  salt!: string;
  @IsOptional()
  @IsUUID()
  senderKeyId?: string;
  @Length(3, 255)
  @IsNotEmpty()
  description!: string;
}
