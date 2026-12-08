-- CreateTable
CREATE TABLE "site_sessions" (
    "id" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "city" TEXT,
    "country" TEXT,
    "device" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "landingPath" TEXT,
    "pageviews" INTEGER NOT NULL DEFAULT 0,
    "addedToCart" BOOLEAN NOT NULL DEFAULT false,
    "reachedCheckout" BOOLEAN NOT NULL DEFAULT false,
    "orderNumber" TEXT,

    CONSTRAINT "site_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site_item_views" (
    "day" DATE NOT NULL,
    "itemType" TEXT NOT NULL,
    "itemId" INTEGER NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "site_item_views_pkey" PRIMARY KEY ("day","itemType","itemId")
);

-- CreateIndex
CREATE INDEX "site_sessions_startedAt_idx" ON "site_sessions"("startedAt");

-- CreateIndex
CREATE INDEX "site_sessions_visitorId_idx" ON "site_sessions"("visitorId");

