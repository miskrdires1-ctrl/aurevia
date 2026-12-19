import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { io, Socket } from 'socket.io-client';
import { API, bearer, createStaffUser, createTestApp, login, registerBusiness, RegisteredBusiness, uniqueSuffix } from './utils';

function applyBpsHalfUp(minor: number, bps: number): number {
  return Math.floor((minor * bps + 5000) / 10000);
}

describe('Restaurant MVP: menu, QR, guest ordering, kitchen display, realtime (e2e)', () => {
  let app: INestApplication;
  let srv: ReturnType<INestApplication['getHttpServer']>;

  let owner: RegisteredBusiness;
  let other: RegisteredBusiness;
  let waiter: { id: string; email: string; password: string; token: string };
  let kitchen: { id: string; email: string; password: string; token: string };
  let taxRateBps: number;

  const ids: Record<string, string> = {};

  beforeAll(async () => {
    app = await createTestApp();
    srv = app.getHttpServer();
    owner = await registerBusiness(app, { planCode: 'PROFESSIONAL', businessType: 'RESTAURANT' });
    const w = await createStaffUser(app, owner.accessToken, ['WAITER']);
    const k = await createStaffUser(app, owner.accessToken, ['KITCHEN_STAFF']);
    waiter = { ...w, token: (await login(app, w.email, w.password)).accessToken };
    kitchen = { ...k, token: (await login(app, k.email, k.password)).accessToken };
    const profile = await request(srv).get(`${API}/tenants/current`).set(bearer(owner.accessToken)).expect(200);
    taxRateBps = profile.body.taxRateBps;
    expect(profile.body.serviceChargeBps).toBe(0);
  });

  afterAll(async () => {
    await app.close();
  });

  // ── Menu ────────────────────────────────────────────────────────────────
  it('builds a menu with stations, categories, items, variants and modifier groups', async () => {
    const station = await request(srv)
      .post(`${API}/kitchen/stations`)
      .set(bearer(owner.accessToken))
      .send({ branchId: owner.branchId, name: 'Main Kitchen', code: 'MAIN' })
      .expect(201);
    ids.mainStation = station.body.id;
    const grill = await request(srv)
      .post(`${API}/kitchen/stations`)
      .set(bearer(owner.accessToken))
      .send({ branchId: owner.branchId, name: 'Grill', code: 'GRILL' })
      .expect(201);
    ids.grillStation = grill.body.id;
    await request(srv)
      .post(`${API}/kitchen/stations`)
      .set(bearer(owner.accessToken))
      .send({ branchId: owner.branchId, name: 'Duplicate', code: 'MAIN' })
      .expect(409);

    const menu = await request(srv).post(`${API}/menu`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, name: 'Main Menu' }).expect(201);
    ids.menu = menu.body.id;
    expect(menu.body.isDefault).toBe(true);

    const mains = await request(srv)
      .post(`${API}/menu/categories`)
      .set(bearer(owner.accessToken))
      .send({ menuId: menu.body.id, name: 'Mains', stationId: ids.mainStation, sortOrder: 0 })
      .expect(201);
    ids.mainsCategory = mains.body.id;
    const grills = await request(srv)
      .post(`${API}/menu/categories`)
      .set(bearer(owner.accessToken))
      .send({ menuId: menu.body.id, name: 'Grill', stationId: ids.grillStation, sortOrder: 1 })
      .expect(201);
    ids.grillCategory = grills.body.id;

    const group = await request(srv)
      .post(`${API}/menu/modifier-groups`)
      .set(bearer(owner.accessToken))
      .send({
        name: 'Portion',
        selectionType: 'SINGLE',
        isRequired: true,
        modifiers: [
          { name: 'Regular', priceDeltaMinor: 0, isDefault: true },
          { name: 'Large', priceDeltaMinor: 5000 },
        ],
      })
      .expect(201);
    ids.portionGroup = group.body.id;
    expect(group.body.modifiers).toHaveLength(2);
    expect(group.body.maxSelections).toBe(1);
    ids.modRegular = group.body.modifiers.find((m: { name: string }) => m.name === 'Regular').id;
    ids.modLarge = group.body.modifiers.find((m: { name: string }) => m.name === 'Large').id;

    const doro = await request(srv)
      .post(`${API}/menu/items`)
      .set(bearer(owner.accessToken))
      .send({
        categoryId: ids.mainsCategory,
        name: 'Doro Wat',
        basePriceMinor: 45000,
        prepMinutes: 20,
        dietaryTags: ['spicy'],
        allergens: ['egg'],
        modifierGroupIds: [ids.portionGroup],
      })
      .expect(201);
    ids.doro = doro.body.id;
    expect(doro.body.modifierGroups).toHaveLength(1);
    expect(doro.body.modifierGroups[0].group.id).toBe(ids.portionGroup);

    const tibs = await request(srv)
      .post(`${API}/menu/items`)
      .set(bearer(owner.accessToken))
      .send({
        categoryId: ids.grillCategory,
        name: 'Beef Tibs',
        basePriceMinor: 50000,
        prepMinutes: 25,
        variants: [
          { name: '250 g', priceMinor: 50000, isDefault: true },
          { name: '500 g', priceMinor: 90000 },
        ],
      })
      .expect(201);
    ids.tibs = tibs.body.id;
    ids.tibsLarge = tibs.body.variants.find((v: { name: string }) => v.name === '500 g').id;

    // Validation and permission checks
    await request(srv).post(`${API}/menu/items`).set(bearer(owner.accessToken)).send({ categoryId: ids.mainsCategory, name: '', basePriceMinor: -5 }).expect(400);
    await request(srv).get(`${API}/menu`).set(bearer(waiter.token)).expect(200);
    await request(srv).get(`${API}/menu`).set(bearer(kitchen.token)).expect(200);
    await request(srv).post(`${API}/menu/categories`).set(bearer(kitchen.token)).send({ menuId: ids.menu, name: 'Nope' }).expect(403);
    await request(srv).post(`${API}/menu/items`).set(bearer(waiter.token)).send({ categoryId: ids.mainsCategory, name: 'Nope', basePriceMinor: 100 }).expect(403);

    const tree = await request(srv).get(`${API}/menu?branchId=${owner.branchId}`).set(bearer(owner.accessToken)).expect(200);
    expect(tree.body).toHaveLength(1);
    expect(tree.body[0].categories).toHaveLength(2);
    const mainsCat = tree.body[0].categories.find((c: { name: string }) => c.name === 'Mains');
    expect(mainsCat.items[0].name).toBe('Doro Wat');
    expect(mainsCat.station.code).toBe('MAIN');
  });

  // ── Tables & QR ─────────────────────────────────────────────────────────
  it('manages tables and issues random, revocable, rotatable QR tokens', async () => {
    const t1 = await request(srv).post(`${API}/tables`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, name: 'Table 1', code: 'T01', capacity: 4, zone: 'Hall' }).expect(201);
    ids.t1 = t1.body.id;
    const t2 = await request(srv).post(`${API}/tables`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, name: 'Table 2', code: 'T02', capacity: 2 }).expect(201);
    ids.t2 = t2.body.id;
    await request(srv).post(`${API}/tables`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, name: 'Dup', code: 'T01' }).expect(409);
    await request(srv).post(`${API}/tables`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, name: 'Bad code', code: 'has space!' }).expect(400);

    await request(srv).post(`${API}/qr-codes`).set(bearer(owner.accessToken)).send({}).expect(400);

    const qr1 = await request(srv).post(`${API}/qr-codes`).set(bearer(owner.accessToken)).send({ tableId: ids.t1 }).expect(201);
    ids.qr1 = qr1.body.id;
    expect(qr1.body.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(qr1.body.token).not.toContain(ids.t1);
    expect(qr1.body.guestUrl).toContain(`/guest/${qr1.body.token}`);
    expect(qr1.body.isRedeemable).toBe(true);

    const qrSecond = await request(srv).post(`${API}/qr-codes`).set(bearer(owner.accessToken)).send({ tableId: ids.t1, label: 'Second copy' }).expect(201);
    const revoked = await request(srv).post(`${API}/qr-codes/${qrSecond.body.id}/revoke`).set(bearer(owner.accessToken)).expect(201);
    expect(revoked.body.isActive).toBe(false);
    expect(revoked.body.isRedeemable).toBe(false);
    await request(srv).post(`${API}/qr-codes/${qrSecond.body.id}/revoke`).set(bearer(owner.accessToken)).expect(409);
    await request(srv).get(`${API}/guest/${qrSecond.body.token}`).expect(404);

    const rotated = await request(srv).post(`${API}/qr-codes/${ids.qr1}/rotate`).set(bearer(owner.accessToken)).expect(201);
    expect(rotated.body.token).not.toBe(qr1.body.token);
    expect(rotated.body.tableId).toBe(ids.t1);
    ids.qrToken = rotated.body.token;
    await request(srv).get(`${API}/guest/${qr1.body.token}`).expect(404);

    const active = await request(srv).get(`${API}/qr-codes?tableId=${ids.t1}`).set(bearer(owner.accessToken)).expect(200);
    expect(active.body).toHaveLength(1);
    expect(active.body[0].token).toBe(rotated.body.token);
    const all = await request(srv).get(`${API}/qr-codes?tableId=${ids.t1}&includeRevoked=true`).set(bearer(owner.accessToken)).expect(200);
    expect(all.body).toHaveLength(3);

    // Permissions
    await request(srv).get(`${API}/qr-codes`).set(bearer(waiter.token)).expect(200);
    await request(srv).post(`${API}/qr-codes`).set(bearer(waiter.token)).send({ tableId: ids.t1 }).expect(403);
    await request(srv).get(`${API}/tables`).set(bearer(kitchen.token)).expect(403);
    await request(srv).get(`${API}/tables`).set(bearer(waiter.token)).expect(200);

    await request(srv).patch(`${API}/tables/${ids.t2}/status`).set(bearer(owner.accessToken)).send({ status: 'RESERVED' }).expect(200);
    await request(srv).patch(`${API}/tables/${ids.t2}/status`).set(bearer(owner.accessToken)).send({ status: 'AVAILABLE' }).expect(200);
    await request(srv).patch(`${API}/tables/${ids.t2}/status`).set(bearer(owner.accessToken)).send({ status: 'ON_FIRE' }).expect(400);
  });

  // ── Guest menu ──────────────────────────────────────────────────────────
  it('serves the guest menu from a token without leaking tenant internals', async () => {
    const res = await request(srv).get(`${API}/guest/${ids.qrToken}/menu`).expect(200);
    expect(typeof res.body.businessName).toBe('string');
    expect(res.body.businessName.length).toBeGreaterThan(0);
    expect(res.body.tableName).toBe('Table 1');
    expect(res.body.currency).toBe('ETB');
    expect(res.body.tenantId).toBeUndefined();
    expect(res.body.categories).toHaveLength(2);
    const json = JSON.stringify(res.body);
    expect(json).not.toContain(owner.tenantId);
    expect(json).not.toContain(owner.branchId);
    expect(json).not.toContain('tenantId');

    const mains = res.body.categories.find((c: { name: string }) => c.name === 'Mains');
    const doro = mains.items.find((i: { name: string }) => i.name === 'Doro Wat');
    expect(doro.basePriceMinor).toBe(45000);
    expect(doro.modifierGroups).toHaveLength(1);
    expect(doro.modifierGroups[0].modifiers.map((m: { name: string }) => m.name)).toEqual(['Regular', 'Large']);
    const grill = res.body.categories.find((c: { name: string }) => c.name === 'Grill');
    expect(grill.items[0].variants).toHaveLength(2);

    await request(srv).get(`${API}/guest/not-a-real-token-000000000000`).expect(404);
    await request(srv).get(`${API}/guest/short`).expect(404);
  });

  // ── Guest ordering ──────────────────────────────────────────────────────
  it('places guest orders with server-side pricing, idempotency and moderation of invalid input', async () => {
    const items = [
      { menuItemId: ids.doro, quantity: 2, modifierIds: [ids.modLarge], specialInstructions: 'No chilli' },
      { menuItemId: ids.tibs, quantity: 1, variantId: ids.tibsLarge },
    ];
    // Idempotency-Key required
    await request(srv).post(`${API}/guest/${ids.qrToken}/orders`).send({ items }).expect(400);

    // Client cannot smuggle prices
    await request(srv)
      .post(`${API}/guest/${ids.qrToken}/orders`)
      .set('Idempotency-Key', `bad-${uniqueSuffix()}`)
      .send({ items: [{ menuItemId: ids.doro, quantity: 1, modifierIds: [ids.modRegular], unitPriceMinor: 1 }] })
      .expect(400);

    // Required modifier group enforced
    await request(srv)
      .post(`${API}/guest/${ids.qrToken}/orders`)
      .set('Idempotency-Key', `bad-${uniqueSuffix()}`)
      .send({ items: [{ menuItemId: ids.doro, quantity: 1 }] })
      .expect(400);

    const key = `guest-key-${uniqueSuffix()}`;
    const placed = await request(srv).post(`${API}/guest/${ids.qrToken}/orders`).set('Idempotency-Key', key).send({ guestName: 'Guest One', guestCount: 2, items }).expect(201);
    ids.guestOrder = placed.body.order.id;
    expect(placed.body.created).toBe(true);
    const order = placed.body.order;
    expect(order.orderNumber).toBe('ORD-000001');
    expect(order.status).toBe('PENDING');
    expect(order.subtotalMinor).toBe(190000);
    expect(order.taxMinor).toBe(applyBpsHalfUp(190000, taxRateBps));
    expect(order.totalMinor).toBe(190000 + order.taxMinor);
    const doroLine = order.items.find((i: { nameSnapshot: string }) => i.nameSnapshot === 'Doro Wat');
    expect(doroLine.unitPriceMinor).toBe(45000);
    expect(doroLine.modifiersTotalMinor).toBe(5000);
    expect(doroLine.lineSubtotalMinor).toBe(100000);
    expect(doroLine.taxMinor).toBe(applyBpsHalfUp(100000, taxRateBps));
    expect(doroLine.lineTotalMinor).toBe(100000 + doroLine.taxMinor);
    expect(doroLine.specialInstructions).toBe('No chilli');
    const tibsLine = order.items.find((i: { nameSnapshot: string }) => i.nameSnapshot === 'Beef Tibs');
    expect(tibsLine.variantNameSnapshot).toBe('500 g');
    expect(tibsLine.lineSubtotalMinor).toBe(90000);
    expect(order.items.reduce((s: number, i: { taxMinor: number }) => s + i.taxMinor, 0)).toBe(order.taxMinor);

    // Replay with the same key returns the same order and creates nothing new
    const replay = await request(srv).post(`${API}/guest/${ids.qrToken}/orders`).set('Idempotency-Key', key).send({ guestName: 'Guest One', guestCount: 2, items }).expect(201);
    expect(replay.body.created).toBe(false);
    expect(replay.body.order.id).toBe(order.id);

    // A new key creates a new order with the next sequence number
    const second = await request(srv).post(`${API}/guest/${ids.qrToken}/orders`).set('Idempotency-Key', `guest-key-${uniqueSuffix()}`).send({ items: [{ menuItemId: ids.doro, quantity: 1, modifierIds: [ids.modRegular] }] }).expect(201);
    ids.guestOrder2 = second.body.order.id;
    expect(second.body.order.orderNumber).toBe('ORD-000002');
    expect(second.body.order.guestName).toBeNull();

    // Tracking is scoped to the QR / table
    await request(srv).get(`${API}/guest/${ids.qrToken}/orders/${order.id}`).expect(200);
    await request(srv).get(`${API}/guest/${ids.qrToken}/orders/${ids.t1}`).expect(404);

    // Unavailable items are refused at checkout
    await request(srv).patch(`${API}/menu/items/${ids.doro}`).set(bearer(owner.accessToken)).send({ isAvailable: false }).expect(200);
    await request(srv)
      .post(`${API}/guest/${ids.qrToken}/orders`)
      .set('Idempotency-Key', `guest-key-${uniqueSuffix()}`)
      .send({ items: [{ menuItemId: ids.doro, quantity: 1, modifierIds: [ids.modRegular] }] })
      .expect(409);
    await request(srv).patch(`${API}/menu/items/${ids.doro}`).set(bearer(owner.accessToken)).send({ isAvailable: true }).expect(200);

    // 7. order must not have reached the kitchen before staff confirmation
    const detail = await request(srv).get(`${API}/orders/${order.id}`).set(bearer(owner.accessToken)).expect(200);
    expect(detail.body.source).toBe('GUEST_QR');
    expect(detail.body.kitchenTickets).toHaveLength(0);
  });

  // ── Waiter order, kitchen display, lifecycle ────────────────────────────
  it('runs the waiter → kitchen → serve → complete lifecycle with station routing and table state', async () => {
    // Waiter order with two stations
    const w1 = await request(srv)
      .post(`${API}/orders`)
      .set(bearer(waiter.token))
      .send({
        branchId: owner.branchId,
        tableId: ids.t1,
        guestCount: 2,
        items: [
          { menuItemId: ids.doro, quantity: 1, modifierIds: [ids.modRegular] },
          { menuItemId: ids.tibs, quantity: 1, variantId: ids.tibsLarge },
        ],
      })
      .expect(201);
    ids.waiterOrder = w1.body.id;
    expect(w1.body.status).toBe('CONFIRMED');
    expect(w1.body.source).toBe('WAITER');
    expect(w1.body.orderNumber).toBe('ORD-000003');
    expect(w1.body.waiterId).toBe(waiter.id);
    expect(w1.body.kitchenTickets).toHaveLength(2);
    const mainTicket = w1.body.kitchenTickets.find((t: { station: { code: string } }) => t.station.code === 'MAIN');
    const grillTicket = w1.body.kitchenTickets.find((t: { station: { code: string } }) => t.station.code === 'GRILL');
    expect(mainTicket.ticketNumber).toBe('MAIN-000003');
    expect(grillTicket.ticketNumber).toBe('GRILL-000003');
    expect(mainTicket.items[0].nameSnapshot).toBe('Doro Wat');
    expect(grillTicket.items[0].modifiersText).toBeNull();
    expect(mainTicket.dueAt).toBeTruthy();
    ids.mainTicket = mainTicket.id;
    ids.grillTicket = grillTicket.id;
    const mainItem = w1.body.items.find((i: { nameSnapshot: string }) => i.nameSnapshot === 'Doro Wat');
    const grillItem = w1.body.items.find((i: { nameSnapshot: string }) => i.nameSnapshot === 'Beef Tibs');
    expect(mainItem.stationId).toBe(ids.mainStation);
    expect(grillItem.stationId).toBe(ids.grillStation);

    // Table is occupied, has the active order and an assigned waiter
    let tables = await request(srv).get(`${API}/tables`).set(bearer(waiter.token)).expect(200);
    let table = tables.body.find((t: { id: string }) => t.id === ids.t1);
    expect(table.status).toBe('OCCUPIED');
    expect(table.orders.map((o: { id: string }) => o.id)).toContain(ids.waiterOrder);
    expect(table.waiterAssignments).toHaveLength(1);
    expect(table.waiterAssignments[0].waiter.id).toBe(waiter.id);
    expect(table.qrCodes).toHaveLength(1);
    // Occupied tables cannot be set AVAILABLE manually while orders are active
    await request(srv).patch(`${API}/tables/${ids.t1}/status`).set(bearer(waiter.token)).send({ status: 'AVAILABLE' }).expect(409);

    // Staff confirms the first guest order → tickets + table occupancy
    const confirmG1 = await request(srv).patch(`${API}/orders/${ids.guestOrder}/status`).set(bearer(owner.accessToken)).send({ status: 'CONFIRMED' }).expect(200);
    expect(confirmG1.body.status).toBe('CONFIRMED');
    expect(confirmG1.body.confirmedAt).toBeTruthy();
    expect(confirmG1.body.kitchenTickets).toHaveLength(2);
    const guestMainTicket = confirmG1.body.kitchenTickets.find((t: { station: { code: string } }) => t.station.code === 'MAIN');
    const guestGrillTicket = confirmG1.body.kitchenTickets.find((t: { station: { code: string } }) => t.station.code === 'GRILL');
    expect(guestMainTicket).toBeDefined();
    expect(guestGrillTicket).toBeDefined();
    ids.guestTicket = guestMainTicket.id;
    ids.guestGrillTicket = guestGrillTicket.id;
    // Repeating the same transition is rejected
    await request(srv).patch(`${API}/orders/${ids.guestOrder}/status`).set(bearer(owner.accessToken)).send({ status: 'CONFIRMED' }).expect(400);
    // Skipping states is rejected
    await request(srv).patch(`${API}/orders/${ids.waiterOrder}/status`).set(bearer(owner.accessToken)).send({ status: 'SERVED' }).expect(400);

    // Kitchen queue
    const queue = await request(srv).get(`${API}/kitchen/tickets?branchId=${owner.branchId}&stationId=${ids.mainStation}`).set(bearer(kitchen.token)).expect(200);
    expect(queue.body.length).toBeGreaterThanOrEqual(2);
    expect(queue.body.every((t: { stationId: string; status: string }) => t.stationId === ids.mainStation && ['QUEUED', 'PREPARING', 'READY'].includes(t.status))).toBe(true);
    expect(queue.body.map((t: { id: string }) => t.id)).toEqual(expect.arrayContaining([ids.mainTicket, ids.guestTicket]));
    const grillQueue = await request(srv).get(`${API}/kitchen/tickets?branchId=${owner.branchId}&stationId=${ids.grillStation}`).set(bearer(kitchen.token)).expect(200);
    expect(grillQueue.body.every((t: { stationId: string }) => t.stationId === ids.grillStation)).toBe(true);
    expect(grillQueue.body.map((t: { id: string }) => t.id)).toEqual(expect.arrayContaining([ids.grillTicket, ids.guestGrillTicket]));
    expect(grillQueue.body.map((t: { id: string }) => t.id)).not.toContain(ids.mainTicket);

    // Waiter cannot advance kitchen tickets
    await request(srv).patch(`${API}/kitchen/tickets/${ids.mainTicket}/status`).set(bearer(waiter.token)).send({ status: 'PREPARING' }).expect(403);

    // KDS: start MAIN ticket → order moves CONFIRMED → PREPARING
    const started = await request(srv).patch(`${API}/kitchen/tickets/${ids.mainTicket}/status`).set(bearer(kitchen.token)).send({ status: 'PREPARING' }).expect(200);
    expect(started.body.status).toBe('PREPARING');
    expect(started.body.startedAt).toBeTruthy();
    expect(started.body.items[0].status).toBe('PREPARING');
    let w1Detail = await request(srv).get(`${API}/orders/${ids.waiterOrder}`).set(bearer(owner.accessToken)).expect(200);
    expect(w1Detail.body.status).toBe('PREPARING');
    expect(w1Detail.body.preparingAt).toBeTruthy();
    expect(w1Detail.body.items.find((i: { id: string }) => i.id === mainItem.id).status).toBe('PREPARING');
    expect(w1Detail.body.items.find((i: { id: string }) => i.id === grillItem.id).status).toBe('PENDING');

    // KDS: priority + ready on MAIN (GRILL still pending → order stays PREPARING)
    const urgent = await request(srv).patch(`${API}/kitchen/tickets/${ids.mainTicket}/priority`).set(bearer(kitchen.token)).send({ priority: 'URGENT' }).expect(200);
    expect(urgent.body.priority).toBe('URGENT');
    await request(srv).patch(`${API}/kitchen/tickets/${ids.mainTicket}/status`).set(bearer(kitchen.token)).send({ status: 'READY' }).expect(200);
    w1Detail = await request(srv).get(`${API}/orders/${ids.waiterOrder}`).set(bearer(owner.accessToken)).expect(200);
    expect(w1Detail.body.status).toBe('PREPARING');
    expect(w1Detail.body.items.find((i: { id: string }) => i.id === mainItem.id).status).toBe('READY');

    // GRILL ticket: QUEUED → READY directly is allowed for the last station → order READY
    await request(srv).patch(`${API}/kitchen/tickets/${ids.grillTicket}/status`).set(bearer(kitchen.token)).send({ status: 'READY' }).expect(200);
    w1Detail = await request(srv).get(`${API}/orders/${ids.waiterOrder}`).set(bearer(owner.accessToken)).expect(200);
    expect(w1Detail.body.status).toBe('READY');
    expect(w1Detail.body.readyAt).toBeTruthy();
    expect(w1Detail.body.kitchenTickets.every((t: { status: string }) => ['READY', 'COMPLETED'].includes(t.status))).toBe(true);

    // Completed ticket cannot move or be reprioritised
    await request(srv).patch(`${API}/kitchen/tickets/${ids.grillTicket}/status`).set(bearer(kitchen.token)).send({ status: 'COMPLETED' }).expect(200);
    await request(srv).patch(`${API}/kitchen/tickets/${ids.grillTicket}/status`).set(bearer(kitchen.token)).send({ status: 'READY' }).expect(400);
    await request(srv).patch(`${API}/kitchen/tickets/${ids.grillTicket}/priority`).set(bearer(kitchen.token)).send({ priority: 'HIGH' }).expect(409);

    // Serve then complete
    const served = await request(srv).patch(`${API}/orders/${ids.waiterOrder}/status`).set(bearer(owner.accessToken)).send({ status: 'SERVED' }).expect(200);
    expect(served.body.servedAt).toBeTruthy();
    expect(served.body.items.every((i: { status: string }) => i.status === 'SERVED')).toBe(true);
    expect(served.body.kitchenTickets.every((t: { status: string }) => t.status === 'COMPLETED')).toBe(true);
    // SERVED orders cannot be cancelled anymore
    await request(srv).patch(`${API}/orders/${ids.waiterOrder}/status`).set(bearer(owner.accessToken)).send({ status: 'CANCELLED', note: 'too late' }).expect(400);

    await request(srv).patch(`${API}/orders/${ids.waiterOrder}/status`).set(bearer(owner.accessToken)).send({ status: 'COMPLETED' }).expect(200);
    // Table stays occupied because guest orders are still active
    tables = await request(srv).get(`${API}/tables`).set(bearer(owner.accessToken)).expect(200);
    table = tables.body.find((t: { id: string }) => t.id === ids.t1);
    expect(table.status).toBe('OCCUPIED');
  });

  it('cancels orders safely: permission, reason, ticket cancellation and freeing the table', async () => {
    // Waiter lacks orders:cancel
    await request(srv).patch(`${API}/orders/${ids.guestOrder2}/status`).set(bearer(waiter.token)).send({ status: 'CANCELLED', note: 'Guest left' }).expect(403);
    // Reason required
    await request(srv).patch(`${API}/orders/${ids.guestOrder2}/status`).set(bearer(owner.accessToken)).send({ status: 'CANCELLED' }).expect(400);
    const cancelled = await request(srv).patch(`${API}/orders/${ids.guestOrder2}/status`).set(bearer(owner.accessToken)).send({ status: 'CANCELLED', note: 'Guest left' }).expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(cancelled.body.cancelReason).toBe('Guest left');
    expect(cancelled.body.cancelledAt).toBeTruthy();
    expect(cancelled.body.items.every((i: { status: string }) => i.status === 'CANCELLED')).toBe(true);
    // Terminal state
    await request(srv).patch(`${API}/orders/${ids.guestOrder2}/status`).set(bearer(owner.accessToken)).send({ status: 'CONFIRMED' }).expect(400);

    // Finish the confirmed guest order through KDS → served → completed frees the table
    await request(srv).patch(`${API}/kitchen/tickets/${ids.guestTicket}/status`).set(bearer(kitchen.token)).send({ status: 'PREPARING' }).expect(200);
    let g1 = await request(srv).get(`${API}/orders/${ids.guestOrder}`).set(bearer(owner.accessToken)).expect(200);
    expect(g1.body.status).toBe('PREPARING');
    await request(srv).patch(`${API}/kitchen/tickets/${ids.guestTicket}/status`).set(bearer(kitchen.token)).send({ status: 'READY' }).expect(200);
    g1 = await request(srv).get(`${API}/orders/${ids.guestOrder}`).set(bearer(owner.accessToken)).expect(200);
    expect(g1.body.status).toBe('PREPARING');
    await request(srv).patch(`${API}/kitchen/tickets/${ids.guestGrillTicket}/status`).set(bearer(kitchen.token)).send({ status: 'READY' }).expect(200);
    g1 = await request(srv).get(`${API}/orders/${ids.guestOrder}`).set(bearer(owner.accessToken)).expect(200);
    expect(g1.body.status).toBe('READY');
    await request(srv).patch(`${API}/orders/${ids.guestOrder}/status`).set(bearer(owner.accessToken)).send({ status: 'SERVED' }).expect(200);
    await request(srv).patch(`${API}/orders/${ids.guestOrder}/status`).set(bearer(owner.accessToken)).send({ status: 'COMPLETED' }).expect(200);
    const tracked = await request(srv).get(`${API}/guest/${ids.qrToken}/orders/${ids.guestOrder}`).expect(200);
    expect(tracked.body.status).toBe('COMPLETED');

    const tables = await request(srv).get(`${API}/tables`).set(bearer(owner.accessToken)).expect(200);
    const table = tables.body.find((t: { id: string }) => t.id === ids.t1);
    expect(table.status).toBe('AVAILABLE');
    expect(table.waiterAssignments).toHaveLength(0);
    expect(table.orders).toHaveLength(0);

    // Takeaway order (no table): cancellable, no waiter assignment, tickets cancelled
    const takeaway = await request(srv)
      .post(`${API}/orders`)
      .set(bearer(waiter.token))
      .send({ branchId: owner.branchId, type: 'TAKEAWAY', items: [{ menuItemId: ids.doro, quantity: 1, modifierIds: [ids.modRegular] }] })
      .expect(201);
    expect(takeaway.body.type).toBe('TAKEAWAY');
    expect(takeaway.body.tableId).toBeNull();
    expect(takeaway.body.kitchenTickets).toHaveLength(1);
    await request(srv).post(`${API}/orders`).set(bearer(waiter.token)).send({ branchId: owner.branchId, type: 'DINE_IN', items: [{ menuItemId: ids.doro, quantity: 1, modifierIds: [ids.modRegular] }] }).expect(400);
    const cancelTakeaway = await request(srv).patch(`${API}/orders/${takeaway.body.id}/status`).set(bearer(owner.accessToken)).send({ status: 'CANCELLED', note: 'Changed mind' }).expect(200);
    expect(cancelTakeaway.body.kitchenTickets[0].status).toBe('CANCELLED');
  });

  // ── Waiter assignments ──────────────────────────────────────────────────
  it('lets staff assign and end waiters for tables', async () => {
    const assigned = await request(srv).post(`${API}/waiter-assignments`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, waiterId: waiter.id, tableId: ids.t2 }).expect(201);
    expect(assigned.body.isActive).toBe(true);
    const list = await request(srv).get(`${API}/waiter-assignments?branchId=${owner.branchId}`).set(bearer(waiter.token)).expect(200);
    expect(list.body.map((a: { id: string }) => a.id)).toContain(assigned.body.id);
    const ended = await request(srv).delete(`${API}/waiter-assignments/${assigned.body.id}`).set(bearer(owner.accessToken)).expect(200);
    expect(ended.body.isActive).toBe(false);
    await request(srv).delete(`${API}/waiter-assignments/${assigned.body.id}`).set(bearer(owner.accessToken)).expect(404);
    await request(srv).post(`${API}/waiter-assignments`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, waiterId: waiter.id }).expect(400);
    await request(srv).post(`${API}/waiter-assignments`).set(bearer(kitchen.token)).send({ branchId: owner.branchId, waiterId: waiter.id, tableId: ids.t2 }).expect(403);
  });

  // ── Service requests ────────────────────────────────────────────────────
  it('handles guest service requests through acknowledge → resolve → close', async () => {
    const call = await request(srv).post(`${API}/guest/${ids.qrToken}/service-requests`).send({ type: 'CALL_WAITER', message: 'Could we get some water?' }).expect(201);
    expect(call.body.status).toBe('OPEN');
    ids.request = call.body.id;
    await request(srv).post(`${API}/guest/${ids.qrToken}/service-requests`).send({ type: 'FEEDBACK' }).expect(400);
    const feedback = await request(srv).post(`${API}/guest/${ids.qrToken}/service-requests`).send({ type: 'FEEDBACK', rating: 5, message: 'Lovely service' }).expect(201);
    expect(feedback.body.rating).toBe(5);

    await request(srv).patch(`${API}/service-requests/${ids.request}`).set(bearer(kitchen.token)).send({ status: 'ACKNOWLEDGED' }).expect(403);
    const ack = await request(srv).patch(`${API}/service-requests/${ids.request}`).set(bearer(waiter.token)).send({ status: 'ACKNOWLEDGED' }).expect(200);
    expect(ack.body.status).toBe('ACKNOWLEDGED');
    expect(ack.body.acknowledgedAt).toBeTruthy();
    expect(ack.body.handledBy.id).toBe(waiter.id);
    await request(srv).patch(`${API}/service-requests/${ids.request}`).set(bearer(waiter.token)).send({ status: 'ACKNOWLEDGED' }).expect(400);
    const resolved = await request(srv).patch(`${API}/service-requests/${ids.request}`).set(bearer(waiter.token)).send({ status: 'RESOLVED' }).expect(200);
    expect(resolved.body.resolvedAt).toBeTruthy();
    const closed = await request(srv).patch(`${API}/service-requests/${ids.request}`).set(bearer(waiter.token)).send({ status: 'CLOSED' }).expect(200);
    expect(closed.body.status).toBe('CLOSED');
    await request(srv).patch(`${API}/service-requests/${ids.request}`).set(bearer(waiter.token)).send({ status: 'RESOLVED' }).expect(400);

    const list = await request(srv).get(`${API}/service-requests?branchId=${owner.branchId}&type=FEEDBACK`).set(bearer(waiter.token)).expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.rows[0].rating).toBe(5);
    expect(list.body.rows[0].table.name).toBe('Table 1');
  });

  // ── Order listing & filters ─────────────────────────────────────────────
  it('lists and filters orders with pagination', async () => {
    const all = await request(srv).get(`${API}/orders?branchId=${owner.branchId}&pageSize=50`).set(bearer(waiter.token)).expect(200);
    expect(all.body.total).toBe(4);
    expect(all.body.rows[0]._count.items).toBeGreaterThanOrEqual(1);
    const active = await request(srv).get(`${API}/orders?branchId=${owner.branchId}&active=true`).set(bearer(waiter.token)).expect(200);
    expect(active.body.rows.every((o: { status: string }) => ['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'SERVED'].includes(o.status))).toBe(true);
    const cancelled = await request(srv).get(`${API}/orders?branchId=${owner.branchId}&status=CANCELLED`).set(bearer(waiter.token)).expect(200);
    expect(cancelled.body.rows.every((o: { status: string }) => o.status === 'CANCELLED')).toBe(true);
    const search = await request(srv).get(`${API}/orders?branchId=${owner.branchId}&search=ORD-000003`).set(bearer(waiter.token)).expect(200);
    expect(search.body.rows).toHaveLength(1);
    await request(srv).get(`${API}/orders?status=NOT_A_STATUS`).set(bearer(waiter.token)).expect(400);
    await request(srv).get(`${API}/orders?from=not-a-date`).set(bearer(waiter.token)).expect(400);
    await request(srv).get(`${API}/orders`).set(bearer(kitchen.token)).expect(200);
  });

  // ── Tenant isolation ────────────────────────────────────────────────────
  it('keeps every restaurant resource isolated between tenants', async () => {
    other = await registerBusiness(app, { planCode: 'PROFESSIONAL', businessType: 'RESTAURANT' });
    const h = bearer(other.accessToken);
    // Nothing leaks into the other tenant
    expect((await request(srv).get(`${API}/menu`).set(h).expect(200)).body).toHaveLength(0);
    expect((await request(srv).get(`${API}/tables`).set(h).expect(200)).body).toHaveLength(0);
    expect((await request(srv).get(`${API}/qr-codes?includeRevoked=true`).set(h).expect(200)).body).toHaveLength(0);
    expect((await request(srv).get(`${API}/kitchen/stations`).set(h).expect(200)).body).toHaveLength(0);
    expect((await request(srv).get(`${API}/kitchen/tickets?status=QUEUED,PREPARING,READY,COMPLETED,CANCELLED`).set(h).expect(200)).body).toHaveLength(0);
    expect((await request(srv).get(`${API}/service-requests`).set(h).expect(200)).body.total).toBe(0);
    expect((await request(srv).get(`${API}/orders?active=true`).set(h).expect(200)).body.total).toBe(0);

    // Direct object access by id is a 404, not a leak
    await request(srv).get(`${API}/orders/${ids.guestOrder}`).set(h).expect(404);
    await request(srv).patch(`${API}/orders/${ids.guestOrder}`).set(h).send({ status: 'CANCELLED', note: 'x' }).expect(404);
    await request(srv).patch(`${API}/menu/items/${ids.doro}`).set(h).send({ basePriceMinor: 1 }).expect(404);
    await request(srv).patch(`${API}/tables/${ids.t1}/status`).set(h).send({ status: 'CLEANING' }).expect(404);
    await request(srv).delete(`${API}/tables/${ids.t1}`).set(h).expect(404);
    await request(srv).post(`${API}/qr-codes/${ids.qr1}/rotate`).set(h).expect(404);
    await request(srv).post(`${API}/qr-codes/${ids.qr1}/revoke`).set(h).expect(404);
    await request(srv).patch(`${API}/service-requests/${ids.request}`).set(h).send({ status: 'CLOSED' }).expect(404);
    await request(srv).patch(`${API}/kitchen/tickets/${ids.mainTicket}/status`).set(h).send({ status: 'READY' }).expect(404);
    await request(srv).delete(`${API}/kitchen/stations/${ids.mainStation}`).set(h).expect(404);
    await request(srv).patch(`${API}/menu/variants/${ids.tibsLarge}`).set(h).send({ name: 'hacked' }).expect(404);
    await request(srv).patch(`${API}/menu/modifier-groups/${ids.portionGroup}`).set(h).send({ name: 'hacked' }).expect(404);
    // Cannot order another tenant's menu items or attach to its branch
    await request(srv).post(`${API}/orders`).set(h).send({ branchId: other.branchId, items: [{ menuItemId: ids.doro, quantity: 1 }] }).expect(400);
    await request(srv).post(`${API}/orders`).set(h).send({ branchId: owner.branchId, items: [{ menuItemId: ids.doro, quantity: 1 }] }).expect(404);
    // Cannot attach a table to another tenant's branch
    await request(srv).post(`${API}/tables`).set(h).send({ branchId: owner.branchId, name: 'Rogue', code: 'R1' }).expect(404);
  });

  // ── Realtime ────────────────────────────────────────────────────────────
  it('delivers order events to authenticated sockets over WebSockets and rejects bad tokens', async () => {
    if (!app.getHttpServer().listening) await app.listen(0);
    const address = app.getHttpServer().address();
    const port = typeof address === 'object' && address ? address.port : 0;
    expect(port).toBeGreaterThan(0);

    // Bad token is rejected at handshake
    const bad = io(`http://127.0.0.1:${port}/ws`, { auth: { token: 'not-a-token' }, transports: ['websocket'], reconnection: false });
    const badOutcome = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => resolve('timeout'), 5000);
      bad.on('auth_error', () => {
        clearTimeout(timer);
        resolve('auth_error');
      });
      bad.on('disconnect', () => {
        clearTimeout(timer);
        resolve('disconnect');
      });
    });
    bad.disconnect();
    expect(['auth_error', 'disconnect']).toContain(badOutcome);

    // Authenticated kitchen socket receives order.created + order.confirmed for a new guest order
    const client: Socket = io(`http://127.0.0.1:${port}/ws`, { auth: { token: kitchen.token }, transports: ['websocket'], reconnection: false });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('socket connect timeout')), 5000);
      client.on('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      client.on('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    const createdEvent = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('order.created timeout')), 5000);
      client.once('order.created', (payload) => {
        clearTimeout(timer);
        resolve(payload as Record<string, unknown>);
      });
    });
    const placed = await request(srv)
      .post(`${API}/guest/${ids.qrToken}/orders`)
      .set('Idempotency-Key', `realtime-${uniqueSuffix()}`)
      .send({ items: [{ menuItemId: ids.doro, quantity: 1, modifierIds: [ids.modRegular] }] })
      .expect(201);
    const payload = await createdEvent;
    expect(payload.id).toBe(placed.body.order.id);
    expect(payload.orderNumber).toBe(placed.body.order.orderNumber);
    expect(payload.status).toBe('PENDING');
    expect(payload.source).toBe('GUEST_QR');
    client.disconnect();

    // Another tenant's socket must not receive this tenant's events
    const otherClient: Socket = io(`http://127.0.0.1:${port}/ws`, { auth: { token: other.accessToken }, transports: ['websocket'], reconnection: false });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('socket connect timeout')), 5000);
      otherClient.on('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      otherClient.on('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    let leaked = false;
    otherClient.onAny(() => {
      leaked = true;
    });
    await request(srv)
      .post(`${API}/guest/${ids.qrToken}/orders`)
      .set('Idempotency-Key', `realtime-${uniqueSuffix()}`)
      .send({ items: [{ menuItemId: ids.doro, quantity: 1, modifierIds: [ids.modRegular] }] })
      .expect(201);
    await new Promise((r) => setTimeout(r, 300));
    otherClient.disconnect();
    expect(leaked).toBe(false);
  });
});
