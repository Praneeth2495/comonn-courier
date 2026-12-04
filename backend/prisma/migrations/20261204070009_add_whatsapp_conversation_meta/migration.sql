-- CreateTable
CREATE TABLE "WhatsappConversationMeta" (
    "phone" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "label" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsappConversationMeta_pkey" PRIMARY KEY ("phone")
);
