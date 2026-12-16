import { prisma } from '../../lib/prisma.js'
import { getParcel, deleteParcel } from './digylog.client.js'
import { applyStockAndUpdateOrderStatus } from '../stock/stock.service.js'
import { logActivity } from '../admin/activity-log.service.js'
import { sendOrderStatusPush } from '../admin/push.service.js'
import { courierStatusEnglish } from './digylog-statuses.js'

// DIGYLOG status ids (GET /statuses) that move the order in the panel.
// Everything else (postponed, unreachable, in a hub…) is shown, not applied.
const DELIVERED_IDS = new Set([6, 45]) // Livrée, Livrée *
const RETURNED_IDS = new Set([8]) // Retournée (back with the seller)
const CANCELLED_IDS = new Set([7, 25, 46, 52]) // Annulée (by courier / call centre / FC)
const NOT_MOVING_IDS = new Set([0, 13]) // Non envoyée, Supprimée

export function targetStatusFor(statusId) {
  if (statusId == null) return null
  if (DELIVERED_IDS.has(statusId)) return 'DELIVERED'
  if (RETURNED_IDS.has(statusId)) return 'RETURNED'
  if (CANCELLED_IDS.has(statusId)) return 'CANCELLED'
  if (NOT_MOVING_IDS.has(statusId)) return null
  return 'SHIPPING' // received, in transit, out for delivery…
}

// Which panel transitions a courier update may trigger. Never moves an order
// backwards (a late "in transit" after "delivered") and never revives a
// cancelled one.
const ALLOWED_FROM = {
  SHIPPING: ['CONFIRMED'],
  DELIVERED: ['CONFIRMED', 'SHIPPING'],
  RETURNED: ['CONFIRMED', 'SHIPPING', 'DELIVERED'],
  CANCELLED: ['CONFIRMED', 'SHIPPING'],
}

export function nextOrderStatus(current, statusId) {
  const target = targetStatusFor(statusId)
  if (!target || target === current) return null
  return ALLOWED_FROM[target].includes(current) ? target : null
}

/**
 * Hands an order to the active provider once. Called when an order becomes
 * CONFIRMED/SHIPPING. Shop sales never ship; an order that already has a
 * tracking number is never sent again.
 */
export async function dispatchOrder(orderId, provider) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true, packageItems: true, shipment: true },
  })
  if (!order || order.source === 'STORE' || order.shipment?.tracking) return null

  const result = await provider.createShipment(order)
  const data = result.success
    ? {
        tracking: result.tracking,
        costCents: result.costCents,
        statusId: result.statusId ?? null,
        statusLabel: result.statusLabel ?? null,
        city: result.city,
        sentAt: new Date(),
        error: null,
      }
    : { error: result.message || 'تعذر إرسال الطلب' }

  return prisma.shipment.upsert({
    where: { orderId },
    update: data,
    create: { orderId, provider: provider.id, ...data },
  })
}

/**
 * An admin cancelled an order that was already registered at the courier:
 * remove the parcel from DIGYLOG's "No sent" list. A parcel the seller has
 * already sent cannot be deleted through the API — the shipment keeps it and
 * shows why, so it can be cancelled from the DIGYLOG dashboard.
 */
export async function withdrawShipment(orderId) {
  const shipment = await prisma.shipment.findUnique({ where: { orderId } })
  if (!shipment?.tracking || shipment.provider !== 'digylog') return null

  let outcome
  try {
    outcome = await deleteParcel(shipment.tracking)
  } catch (err) {
    outcome = { deleted: false, error: err.message }
  }

  if (outcome.deleted) {
    // Gone at the courier: forget it, so a later re-confirmation registers it again.
    await prisma.shipment.delete({ where: { id: shipment.id } })
    return { deleted: true }
  }
  await prisma.shipment.update({
    where: { id: shipment.id },
    data: { error: `لم يُحذف من DIGYLOG (${outcome.error}) — ألغِه من لوحة DIGYLOG` },
  })
  return { deleted: false, error: outcome.error }
}

/**
 * Pulls the parcel's real state from DIGYLOG and applies it. The webhook only
 * tells us *which* parcel changed — its body is never trusted for the status.
 * `extra` carries informational webhook fields (motif, driver phone).
 */
export async function syncShipment(tracking, extra = {}) {
  const shipment = await prisma.shipment.findUnique({ where: { tracking }, include: { order: true } })
  if (!shipment) return null

  const parcel = await getParcel(tracking)
  const updated = await prisma.shipment.update({
    where: { id: shipment.id },
    data: {
      statusId: parcel.statusId,
      statusLabel: parcel.statusLabel,
      costCents: parcel.costCents,
      lastSyncAt: new Date(),
      error: null,
      ...(extra.motif !== undefined ? { motif: extra.motif || null } : {}),
      ...(extra.driverPhone !== undefined ? { driverPhone: extra.driverPhone || null } : {}),
    },
  })

  // Tell the owner about every courier change, however small. The 15-minute
  // sync re-reads unchanged parcels, so only a real change notifies.
  if (parcel.statusId !== shipment.statusId || parcel.statusLabel !== shipment.statusLabel) {
    sendOrderStatusPush({
      order: shipment.order,
      statusText: courierStatusEnglish(parcel.statusId, parcel.statusLabel),
      tracking,
      reason: extra.motif || null,
    }).catch(() => {})
  }

  const next = nextOrderStatus(shipment.order.status, parcel.statusId)
  if (next) {
    await applyStockAndUpdateOrderStatus(shipment.orderId, next, undefined, null)
    await logActivity({
      actor: { name: 'DIGYLOG' },
      action: 'ORDER_STATUS_SYNCED',
      resourceType: 'ORDER',
      resourceId: shipment.orderId,
      details: { orderNumber: shipment.order.orderNumber, from: shipment.order.status, to: next, tracking, courierStatus: parcel.statusLabel },
    })
  }
  return { shipment: updated, orderStatus: next || shipment.order.status }
}

// Parcels still on their way (order confirmed or shipping). Read-only towards
// DIGYLOG: nothing is created, sent or deleted there.
export async function syncOpenShipments() {
  const open = await prisma.shipment.findMany({
    where: { provider: 'digylog', tracking: { not: null }, order: { status: { in: ['CONFIRMED', 'SHIPPING'] } } },
    select: { tracking: true },
  })
  let failed = 0
  for (const { tracking } of open) {
    try {
      await syncShipment(tracking)
    } catch (err) {
      failed += 1
      console.error('[digylog sync] failed:', tracking, err.message)
    }
  }
  return { checked: open.length, failed }
}

// Safety net for missed webhooks: re-read open parcels every 15 minutes.
export function startShipmentSyncLoop(intervalMs = 15 * 60 * 1000) {
  const run = () => syncOpenShipments().catch((err) => console.error('[digylog sync] loop failed:', err.message))
  setTimeout(run, 60 * 1000)
  return setInterval(run, intervalMs)
}
