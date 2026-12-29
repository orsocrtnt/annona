import { prisma } from "../../src/services/prisma/client";

const day = (date: string) => new Date(`${date}T00:00:00.000Z`);

/** Une entreprise avec au moins une ligne dans chaque table. */
export async function seedCompany(id: string, billing: Record<string, unknown> = {}, notice = { endedOn: "2026-12-28", completedAt: new Date("2027-03-22T06:41:00.000Z") }) {
  const role = async (systemRole: "ADMIN" | "DRIVER") =>
    prisma.role.upsert({ where: { slug: `test-erasure-${systemRole}` }, update: {}, create: { name: systemRole, slug: `test-erasure-${systemRole}`, systemRole } });
  const [admin, driverRole] = [await role("ADMIN"), await role("DRIVER")];
  const c = { companyId: id };
  await prisma.company.create({
    data: {
      id, name: `Fournil ${id}`, slug: id, status: "ACTIVE", email: `contact@${id}.test`, phone: "0102030405", address: "1 rue du Four", city: "Marseille",
      legalName: `Fournil ${id} SARL`, billingAddress: "1 rue du Four", billingPostalCode: "13009", billingCity: "Marseille", depotLatitude: 43.2, depotLongitude: 5.4,
      settings: {
        einvoicing: { vatNumber: "FR12345678901", latePenaltyText: "Trois fois le taux légal" }, billing: { invoice: { footerNote: "Merci" } }, units: ["pièce"],
        termsAccepted: [{ document: "cgv", version: "2026-12-28", acceptedAt: "2026-12-28T10:00:00.000Z", userId: `${id}-boss` }],
        plan: {
          tier: "start",
          options: { autoRounds: false, liveTracking: false, customerNotices: false, einvoicing: false, paymentReminders: false, shops: false },
          billing: { source: "stripe", mode: "live", stripeCustomerId: "cus_test", stripeSubscriptionId: "sub_test", subscriptionStatus: "canceled", endedAt: "2026-12-28T10:00:00.000Z", processedEventIds: ["evt_1"], ...billing },
        },
      },
    },
  });
  const user = (key: string, roleId: string) =>
    prisma.user.create({ data: { ...c, id: `${id}-${key}`, authId: `auth-${id}-${key}`, email: `${key}@${id}.test`, firstName: key, lastName: "Test", status: "ACTIVE", roleId } });
  const boss = await user("boss", admin.id);
  const driver = await user("driver", driverRole.id);
  const zone = await prisma.deliveryZone.create({ data: { ...c, name: "Centre", morningStart: "06:00", morningEnd: "08:00", eveningStart: "17:00", eveningEnd: "19:00" } });
  const slot = await prisma.slot.create({ data: { ...c, zoneId: zone.id, period: "MORNING", startTime: "06:00", endTime: "08:00" } });
  const merchant = (name: string, more: object = {}) =>
    prisma.merchant.create({ data: { ...c, name, address: "2 rue du Port", postalCode: "13001", city: "Marseille", contactName: "Alex", contactPhone: "0600000000", contactEmail: `${name}@client.test`, accessInstructions: "Code 1234", latitude: 43.3, longitude: 5.3, zoneId: zone.id, ...more } });
  const billed = await merchant("facture");
  const prospect = await merchant("jamais-facture");
  const shop = await merchant("boutique", { kind: "SHOP", managerCodeHash: "sel:SECRET_CODE_HASH" });
  const category = await prisma.category.create({ data: { ...c, name: "Pains" } });
  const product = await prisma.product.create({ data: { ...c, categoryId: category.id, name: "Baguette", unit: "pièce", basePriceCents: 110 } });
  const size = await prisma.productSize.create({ data: { ...c, productId: product.id, servings: 6 } });
  await prisma.merchantPrice.create({ data: { ...c, merchantId: billed.id, productId: product.id, priceCents: 100 } });
  await prisma.shopPrice.create({ data: { ...c, shopId: shop.id, productId: product.id, sizeId: size.id, sizeKey: size.id } });
  await prisma.shopStockLot.create({ data: { ...c, shopId: shop.id, productId: product.id, receivedOn: day("2026-12-20"), lastSaleDay: day("2026-12-21"), initialQuantity: 5, quantity: 2 } });
  await prisma.shopDayClose.create({ data: { ...c, shopId: shop.id, productId: product.id, date: day("2026-12-20"), morningStock: 0, receivedGood: 5, receivedDamaged: 0, remaining: 2, sold: 3, discardedExpired: 0, discardedDamaged: 0 } });
  const cake = await prisma.cakeOrder.create({ data: { ...c, shopId: shop.id, productId: product.id, sizeId: size.id, servings: 6, priceCents: 3000, payment: "FULL", paidCents: 3000, customerName: "Camille", customerPhone: "0611111111", pickupAt: day("2026-12-24"), pickupDate: day("2026-12-24") } });
  const promotion = await prisma.promotion.create({ data: { ...c, productId: product.id, promoPriceCents: 80, endsOn: day("2026-12-31"), createdById: boss.id } });
  await prisma.promotionMerchant.create({ data: { ...c, promotionId: promotion.id, merchantId: billed.id } });
  const recurring = await prisma.recurringOrder.create({ data: { ...c, merchantId: billed.id, slotId: slot.id, weekdays: [1, 2], lines: { create: { ...c, productId: product.id, quantity: 10 } } } });
  const invoice = await prisma.invoice.create({
    data: {
      ...c, merchantId: billed.id, number: 1, reference: "F-2026-0001", periodType: "MONTHLY", periodStart: day("2026-12-01"), periodEnd: day("2026-12-31"), issuedAt: day("2027-01-01"),
      dueDate: day("2027-01-31"), subtotalCents: 1860, vatCents: 102, totalCents: 1962,
      lines: {
        create: [
          { ...c, productId: product.id, label: "Baguette", unit: "pièce", quantity: 14, unitPriceCents: 110, vatRateBasisPoints: 550, totalCents: 1540 },
          { ...c, productId: product.id, label: "Baguette (promotion)", unit: "pièce", quantity: 4, unitPriceCents: 80, vatRateBasisPoints: 550, totalCents: 320 },
        ],
      },
      payments: { create: { ...c, amountCents: 1000, method: "VIREMENT", paidAt: day("2027-01-10"), recordedById: boss.id } },
    },
  });
  await prisma.invoiceCounter.create({ data: { ...c, lastNumber: 1 } });
  const order = (reference: string, date: string, delivered: number, more: object = {}) =>
    prisma.order.create({
      data: {
        ...c, reference, merchantId: billed.id, deliveryDate: day(date), slotId: slot.id, status: "DELIVERED", invoiceId: invoice.id, recurringOrderId: recurring.id, createdById: boss.id,
        lines: { create: { ...c, productId: product.id, sizeId: size.id, quantityOrdered: 10, quantityDelivered: delivered, unitPriceFrozenCents: 110, promotionId: promotion.id, promoQuantity: 2, promoUnitPriceCents: 80 } }, ...more,
      },
    });
  const delivered = await order("C-1", "2026-12-10", 10);
  await order("C-2", "2026-12-11", 8);
  await prisma.order.create({ data: { ...c, reference: "C-3", merchantId: shop.id, deliveryDate: day("2026-12-24"), slotId: slot.id, status: "PREPARED", origin: "SHIPMENT", lines: { create: { ...c, productId: product.id, quantityOrdered: 1, cakeOrderId: cake.id } } } });
  await prisma.round.create({ data: { ...c, date: day("2026-12-10"), slotId: slot.id, driverId: driver.id, stops: { create: { ...c, orderId: delivered.id, sequence: 1, incidentPhotoPath: `${id}/stop-1700000000000.jpg` } } } });
  const job = await prisma.operationJob.create({
    data: { ...c, jobKey: `stripe1-erasure:${id}:${notice.endedOn}:7:${boss.id}`, type: "CLIENT_NOTIFICATION", status: "SUCCEEDED", completedAt: notice.completedAt, payload: {} },
  });
  await prisma.invoiceReminder.create({ data: { ...c, invoiceId: invoice.id, result: "SENT", sentById: boss.id, operationJobId: job.id } });
  await prisma.auditLog.create({ data: { ...c, actorId: boss.id, entityType: "Merchant", entityId: prospect.id, action: "CREATE", after: { contactPhone: "0600000000" } } });
  await prisma.supportTicket.create({ data: { ...c, subject: "Retard", message: "…", customerId: boss.id, relatedOrderId: delivered.id, messages: { create: { ...c, body: "Bien reçu", authorId: boss.id } } } });
  await prisma.clientNotification.create({ data: { ...c, userId: boss.id, type: "INFO", title: "Avis", body: "…" } });
  await prisma.driverLocation.create({ data: { ...c, driverId: driver.id, latitude: 43.3, longitude: 5.4 } });
  await prisma.driverPushSubscription.create({ data: { ...c, userId: driver.id, endpoint: `https://push.test/${id}`, p256dh: "p", auth: "a" } });
  return { invoiceId: invoice.id };
}
