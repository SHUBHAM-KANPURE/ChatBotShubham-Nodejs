-- CreateEnum
CREATE TYPE "MemberRole" AS ENUM ('ADMIN', 'MEMBER');

-- AlterTable
ALTER TABLE "Chat" ADD COLUMN "name" TEXT;

-- AlterTable
ALTER TABLE "ChatMember" ADD COLUMN "role" "MemberRole" NOT NULL DEFAULT 'MEMBER';
