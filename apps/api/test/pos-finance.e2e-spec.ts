import { INestApplication } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { API, bearer, createStaffUser, createTestApp, login, registerBusiness, RegisteredBusiness, uniqueSuffix } from './utils';

interface Staff {
  id: string;
  email: string;
  password: string;
  token: string;
}

interface ExpectedBill {
  subtotalMinor: number;
  discountMinor: number;
  serviceChargeMinor: number;
  taxMinor: number;
  totalMinor: number;
  lineTaxes: number[];
}

/**
 * Independent re-implementation of the documented billing rules (money.ts) so the test
 * does not reuse the production function it is verifying:
 *  - subtotal = Σ unitPrice × qty
 *  - service = round_half_up((subtotal − discount) × bps)
 *  - tax per line on the net base (subtotal − discount + service), allocated by line share,
 *    the last line absorbing rounding
 */
function expectedBill(
  lines: Array<{ unitPriceMinor: number; quantity: number }>,
  discountMinor: number,
  taxRateBps: number,
  serviceChargeBps: number,
): ExpectedBill {
  const halfUp = (minor: number, rateBps: number) => Math.floor((minor * rateBps + 5000) / 10000);
  const subtotalMinor = lines.reduce((s, l) => s + l.unitPriceMinor * l.quantity, 0);
  const discount = Math.min(Math.max(discountMinor, 0), subtotalMinor);
  const serviceChargeMinor = halfUp(subtotalMinor - discount, serviceChargeBps);
  const netBase = subtotalMinor - discount + serviceChargeMinor;
  const lineTaxes: number[] = [];
  let allocated = 0;
  let taxMinor = 0;
  lines.forEach((l, idx) => {
    const lineBase = l.unitPriceMinor * l.quantity;
    const base = idx === lines.length - 1 ? netBase - allocated : Math.floor((netBase * lineBase) / subtotalMinor);
    if (idx !== lines.length - 1) allocated += base;
    const tax = halfUp(base, taxRateBps);
    lineTaxes.push(tax);
    taxMinor += tax;
  });
  return {
    subtotalMinor,
    discountMinor: discount,
    serviceChargeMinor,
    taxMinor,
    totalMinor: subtotalMinor - discount + serviceChargeMinor + taxMinor,
    lineTaxes,
  };
}

describe('POS & Finance: registers, shifts, bills, payments, webhooks, refunds, expenses, ledger, reports (e2e)', () => {
  let app: INestApplication;
  let srv: ReturnType<INestApplication['getHttpServer']>;

  let owner: RegisteredBusiness;
  let other: RegisteredBusiness;
  let cashier: Staff;
  let accountant: Staff;
  let waiter: Staff;
  let kitchen: Staff;
  let taxBps: number;
  let serviceBps: number;

  const ids: Record<string, string> = {};
  const nums: Record<string, number> = {};
  const ghost = '00000000-0000-4000-8000-000000000000';
  const DORO = 45000;
  const TIBS = 50000;
  const COFFEE = 12000;

  const bill = (lines: Array<{ unitPriceMinor: number; quantity: number }>, discountMinor = 0) => expectedBill(lines, discountMinor, taxBps, serviceBps);

  async function placeOrder(items: Array<{ menuItemId: string; quantity: number }>, extra: Record<string, unknown> = {}) {
    const res = await request(srv)
      .post(`${API}/orders`)
      .set(bearer(waiter.token))
      .send({ branchId: owner.branchId, type: 'TAKEAWAY', items, ...extra });
    if (res.status !== 201) throw new Error(`placeOrder failed (${res.status}): ${JSON.stringify(res.body)}`);
    return res.body;
  }

  async function getCurrentShift(token: string): Promise<Record<string, any> | null> {
    const res = await request(srv).get(`${API}/pos/shifts/current`).set(bearer(token)).expect(200);
    return res.text ? (JSON.parse(res.text) as Record<string, any>) : null;
  }

  async function completeOrder(orderId: string) {
    for (const status of ['PREPARING', 'READY', 'SERVED', 'COMPLETED']) {
      await request(srv).patch(`${API}/orders/${orderId}/status`).set(bearer(owner.accessToken)).send({ status }).expect(200);
    }
  }

  function pay(token: string, body: Record<string, unknown>, headers: Record<string, string> = {}) {
    let req = request(srv).post(`${API}/payments`).set(bearer(token));
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    return req.send(body);
  }

  const method = (summary: Record<string, any>, code: string) => (summary.methods as Array<Record<string, any>>).find((m) => m.methodKind === code)!;

  function hook(raw: string, signature?: string) {
    const req = request(srv).post(ids.webhookPath).set('Content-Type', 'application/json');
    return signature === undefined ? req.send(raw) : req.set('x-aurevia-signature', signature).send(raw);
  }

  async function connectSocket(token: string, port: number): Promise<Socket> {
    const socket = io(`http://127.0.0.1:${port}/ws`, { auth: { token }, transports: ['websocket'], reconnection: false });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('socket connect timeout')), 5000);
      socket.on('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.on('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    return socket;
  }

  beforeAll(async () => {
    app = await createTestApp();
    srv = app.getHttpServer();
    owner = await registerBusiness(app, { planCode: 'PROFESSIONAL', businessType: 'RESTAURANT' });
    other = await registerBusiness(app, { planCode: 'PROFESSIONAL', businessType: 'RESTAURANT' });
    const c = await createStaffUser(app, owner.accessToken, ['CASHIER']);
    const a = await createStaffUser(app, owner.accessToken, ['ACCOUNTANT']);
    const w = await createStaffUser(app, owner.accessToken, ['WAITER']);
    const k = await createStaffUser(app, owner.accessToken, ['KITCHEN_STAFF']);
    cashier = { ...c, token: (await login(app, c.email, c.password)).accessToken };
    accountant = { ...a, token: (await login(app, a.email, a.password)).accessToken };
    waiter = { ...w, token: (await login(app, w.email, w.password)).accessToken };
    kitchen = { ...k, token: (await login(app, k.email, k.password)).accessToken };
    const profile = await request(srv).get(`${API}/tenants/current`).set(bearer(owner.accessToken)).expect(200);
    taxBps = profile.body.taxRateBps;
    serviceBps = profile.body.serviceChargeBps;
    expect(serviceBps).toBe(0);
    expect(taxBps).toBeGreaterThan(0);
  });

  afterAll(async () => {
    await app.close();
  });

  // ── Setup: menu + table ─────────────────────────────────────────────────
  it('sets up a menu (station, category, priced items) and a table for the POS flows', async () => {
    const station = await request(srv).post(`${API}/kitchen/stations`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, name: 'Main Kitchen', code: 'MAIN' }).expect(201);
    ids.station = station.body.id;
    const menu = await request(srv).post(`${API}/menu`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, name: 'Main Menu' }).expect(201);
    ids.menu = menu.body.id;
    const category = await request(srv).post(`${API}/menu/categories`).set(bearer(owner.accessToken)).send({ menuId: menu.body.id, name: 'Mains', stationId: ids.station, sortOrder: 0 }).expect(201);
    ids.category = category.body.id;
    const makeItem = async (name: string, basePriceMinor: number) => {
      const res = await request(srv).post(`${API}/menu/items`).set(bearer(owner.accessToken)).send({ categoryId: ids.category, name, basePriceMinor, prepMinutes: 10 }).expect(201);
      return res.body.id as string;
    };
    ids.doro = await makeItem('Doro Wat', DORO);
    ids.tibs = await makeItem('Beef Tibs', TIBS);
    ids.coffee = await makeItem('Iced Coffee', COFFEE);
    const table = await request(srv).post(`${API}/tables`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, name: 'Table 1', code: 'T01', capacity: 4 }).expect(201);
    ids.t1 = table.body.id;
  });

  // ── Registers ───────────────────────────────────────────────────────────
  it('manages cash registers per branch with validation, duplicate protection and permissions', async () => {
    expect((await request(srv).get(`${API}/pos/registers`).set(bearer(cashier.token)).expect(200)).body).toEqual([]);
    await request(srv).post(`${API}/pos/registers`).set(bearer(cashier.token)).send({ branchId: owner.branchId, name: 'Rogue Register', code: 'RG' }).expect(403);
    await request(srv).post(`${API}/pos/registers`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, name: 'Bad Code Register', code: 'bad code!' }).expect(400);
    await request(srv).post(`${API}/pos/registers`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, name: 'X', code: 'SHORT' }).expect(400);
    await request(srv).post(`${API}/pos/registers`).set(bearer(owner.accessToken)).send({ branchId: other.branchId, name: 'Foreign Branch', code: 'FB' }).expect(404);

    const main = await request(srv).post(`${API}/pos/registers`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, name: 'Main Cashier', code: 'MAIN' }).expect(201);
    expect(main.body).toMatchObject({ code: 'MAIN', name: 'Main Cashier', branchId: owner.branchId, branchName: owner.branchName, isActive: true, openShift: null });
    ids.registerMain = main.body.id;
    await request(srv).post(`${API}/pos/registers`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, name: 'Duplicate Main', code: 'MAIN' }).expect(409);
    const front = await request(srv).post(`${API}/pos/registers`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, name: 'Front Desk', code: 'FRONT' }).expect(201);
    ids.registerFront = front.body.id;

    const list = await request(srv).get(`${API}/pos/registers?branchId=${owner.branchId}`).set(bearer(cashier.token)).expect(200);
    expect(list.body).toHaveLength(2);
    expect(list.body.map((r: any) => r.code).sort()).toEqual(['FRONT', 'MAIN']);

    // rename requires finance:manage
    await request(srv).patch(`${API}/pos/registers/${ids.registerFront}`).set(bearer(cashier.token)).send({ name: 'Nope' }).expect(403);
    const renamed = await request(srv).patch(`${API}/pos/registers/${ids.registerFront}`).set(bearer(owner.accessToken)).send({ name: 'Front Desk 1' }).expect(200);
    expect(renamed.body.name).toBe('Front Desk 1');
    await request(srv).patch(`${API}/pos/registers/${ghost}`).set(bearer(owner.accessToken)).send({ name: 'Ghost' }).expect(404);

    // an inactive register cannot start a shift
    const off = await request(srv).patch(`${API}/pos/registers/${ids.registerFront}`).set(bearer(owner.accessToken)).send({ isActive: false }).expect(200);
    expect(off.body.isActive).toBe(false);
    const inactiveShift = await request(srv).post(`${API}/pos/shifts`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, registerId: ids.registerFront, openingFloatMinor: 0 }).expect(409);
    expect(inactiveShift.body.message).toMatch(/inactive/i);
    const on = await request(srv).patch(`${API}/pos/registers/${ids.registerFront}`).set(bearer(owner.accessToken)).send({ isActive: true }).expect(200);
    expect(on.body.isActive).toBe(true);
  });

  // ── Shifts ──────────────────────────────────────────────────────────────
  it('opens cashier shifts with one open shift per register and per cashier', async () => {
    expect(await getCurrentShift(cashier.token)).toBeNull();
    await request(srv).post(`${API}/pos/shifts`).set(bearer(cashier.token)).send({ branchId: owner.branchId, registerId: ids.registerMain, openingFloatMinor: -1 }).expect(400);
    await request(srv).post(`${API}/pos/shifts`).set(bearer(accountant.token)).send({ branchId: owner.branchId, registerId: ids.registerMain, openingFloatMinor: 0 }).expect(403);
    await request(srv).post(`${API}/pos/shifts`).set(bearer(cashier.token)).send({ branchId: owner.branchId, registerId: ghost, openingFloatMinor: 0 }).expect(404);
    // register and branch must belong together
    await request(srv).post(`${API}/pos/shifts`).set(bearer(owner.accessToken)).send({ branchId: other.branchId, registerId: ids.registerMain, openingFloatMinor: 0 }).expect(400);

    const opened = await request(srv).post(`${API}/pos/shifts`).set(bearer(cashier.token)).send({ branchId: owner.branchId, registerId: ids.registerMain, openingFloatMinor: 50000, notes: 'Morning shift' }).expect(201);
    const s = opened.body;
    ids.shift1 = s.id;
    expect(s).toMatchObject({
      status: 'OPEN',
      branchId: owner.branchId,
      branchName: owner.branchName,
      registerId: ids.registerMain,
      registerName: 'Main Cashier',
      registerCode: 'MAIN',
      cashierId: cashier.id,
      cashierName: 'Staff Member',
      openingFloatMinor: 50000,
      expectedCashMinor: 50000,
      countedCashMinor: null,
      varianceMinor: null,
      cashPaymentsMinor: 0,
      cashRefundsMinor: 0,
      nonCashExpectedMinor: 0,
      paymentsCount: 0,
      refundsCount: 0,
      notes: 'Morning shift',
      closedAt: null,
      reconciliationRecords: [],
    });
    expect(s.openedAt).toBeTruthy();
    expect((s.methods as any[]).map((m) => m.methodKind)).toEqual(['CASH', 'TELEBIRR', 'CBE_BIRR', 'BANK_TRANSFER', 'CARD']);
    expect(method(s, 'CASH')).toEqual({ methodKind: 'CASH', label: 'Cash', openingFloatMinor: 50000, paymentsMinor: 0, refundsMinor: 0, expectedMinor: 50000, countedMinor: null, varianceMinor: null, paymentsCount: 0, refundsCount: 0 });
    expect(method(s, 'TELEBIRR')).toMatchObject({ label: 'Telebirr', openingFloatMinor: 0, expectedMinor: 0 });

    // one open shift per cashier
    const secondForCashier = await request(srv).post(`${API}/pos/shifts`).set(bearer(cashier.token)).send({ branchId: owner.branchId, registerId: ids.registerFront, openingFloatMinor: 0 }).expect(409);
    expect(secondForCashier.body.message).toMatch(/already have an open shift/i);

    // the owner (who also holds pos:use) opens a second shift on the other register
    const ownerShift = await request(srv).post(`${API}/pos/shifts`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, registerId: ids.registerFront, openingFloatMinor: 100000 }).expect(201);
    ids.shiftOwner = ownerShift.body.id;
    expect(ownerShift.body).toMatchObject({ status: 'OPEN', cashierId: owner.userId, registerCode: 'FRONT', openingFloatMinor: 100000, expectedCashMinor: 100000 });

    // one open shift per register (same user retrying, or someone else)
    await request(srv).post(`${API}/pos/shifts`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, registerId: ids.registerMain, openingFloatMinor: 0 }).expect(409);
    await request(srv).post(`${API}/pos/shifts`).set(bearer(owner.accessToken)).send({ branchId: owner.branchId, registerId: ids.registerFront, openingFloatMinor: 0 }).expect(409);

    const mine = await getCurrentShift(cashier.token);
    expect(mine && mine.id).toBe(ids.shift1);
    const ownerMine = await getCurrentShift(owner.accessToken);
    expect(ownerMine && ownerMine.id).toBe(ids.shiftOwner);

    const list = await request(srv).get(`${API}/pos/shifts?branchId=${owner.branchId}&status=OPEN`).set(bearer(accountant.token)).expect(200);
    expect(list.body.total).toBe(2);
    expect(list.body.rows.find((r: any) => r.id === ids.shift1)).toMatchObject({ status: 'OPEN', expectedCashMinor: 50000, countedCashMinor: null, varianceMinor: null, registerCode: 'MAIN', cashierName: 'Staff Member' });

    const detail = await request(srv).get(`${API}/pos/shifts/${ids.shift1}`).set(bearer(accountant.token)).expect(200);
    expect(detail.body.id).toBe(ids.shift1);
    await request(srv).get(`${API}/pos/shifts/${ghost}`).set(bearer(accountant.token)).expect(404);

    // registers expose the open shift summary
    const registers = await request(srv).get(`${API}/pos/registers`).set(bearer(cashier.token)).expect(200);
    const mainReg = registers.body.find((r: any) => r.id === ids.registerMain);
    expect(mainReg.openShift).toMatchObject({ id: ids.shift1, cashierId: cashier.id, cashierName: 'Staff Member', openingFloatMinor: 50000 });
    const frontReg = registers.body.find((r: any) => r.id === ids.registerFront);
    expect(frontReg.openShift).toMatchObject({ id: ids.shiftOwner, cashierId: owner.userId });

    // a register with an open shift cannot be deactivated
    const blocked = await request(srv).patch(`${API}/pos/registers/${ids.registerMain}`).set(bearer(owner.accessToken)).send({ isActive: false }).expect(409);
    expect(blocked.body.message).toMatch(/open shift/i);
  });

  // ── Bills & cash payments ───────────────────────────────────────────────
  it('records cash payments only against the cashier’s open shift, with tendered/change, receipts, ledger and idempotency', async () => {
    const o1 = await placeOrder([{ menuItemId: ids.doro, quantity: 2 }, { menuItemId: ids.tibs, quantity: 1 }], { type: 'DINE_IN', tableId: ids.t1, guestCount: 3 });
    ids.order1 = o1.id;
    ids.order1Number = o1.orderNumber;
    const t1 = bill([{ unitPriceMinor: DORO, quantity: 2 }, { unitPriceMinor: TIBS, quantity: 1 }]);
    expect(o1).toMatchObject({ status: 'CONFIRMED', source: 'WAITER', type: 'DINE_IN', tableId: ids.t1, subtotalMinor: 140000, discountMinor: 0, serviceChargeMinor: t1.serviceChargeMinor, taxMinor: t1.taxMinor, totalMinor: t1.totalMinor, paidMinor: 0 });
    nums.T1 = o1.totalMinor;

    // bill list & detail
    const bills = await request(srv).get(`${API}/pos/bills?branchId=${owner.branchId}&status=open`).set(bearer(cashier.token)).expect(200);
    expect(bills.body.total).toBe(1);
    expect(bills.body.rows[0]).toMatchObject({ id: ids.order1, orderNumber: o1.orderNumber, dueMinor: nums.T1, isSettled: false, itemCount: 2, paymentCount: 0, tableName: 'Table 1', branchName: owner.branchName, waiterName: 'Staff Member', type: 'DINE_IN' });
    const searched = await request(srv).get(`${API}/pos/bills?search=${encodeURIComponent(o1.orderNumber)}`).set(bearer(cashier.token)).expect(200);
    expect(searched.body.total).toBe(1);
    await request(srv).get(`${API}/pos/bills?status=bogus`).set(bearer(cashier.token)).expect(400);

    const detail = await request(srv).get(`${API}/pos/bills/${ids.order1}`).set(bearer(cashier.token)).expect(200);
    expect(detail.body).toMatchObject({ id: ids.order1, dueMinor: nums.T1, isSettled: false, isFullyPaid: false, canDiscount: true, canSplit: true, paidMinor: 0 });
    expect(detail.body.items).toHaveLength(2);
    expect(detail.body.items.map((i: any) => i.nameSnapshot).sort()).toEqual(['Beef Tibs', 'Doro Wat']);
    expect(detail.body.items.reduce((s: number, i: any) => s + i.lineTotalMinor, 0)).toBe(nums.T1);
    expect(detail.body.payments).toEqual([]);
    // the accountant has no POS access; waiters cannot read bills
    await request(srv).get(`${API}/pos/bills`).set(bearer(accountant.token)).expect(403);
    await request(srv).get(`${API}/pos/bills/${ids.order1}`).set(bearer(accountant.token)).expect(403);
    await request(srv).get(`${API}/pos/bills`).set(bearer(waiter.token)).expect(403);
    await request(srv).get(`${API}/pos/bills/${ghost}`).set(bearer(cashier.token)).expect(404);

    // validation on payment creation
    await pay(cashier.token, { orderId: ids.order1, methodKind: 'CASH', amountMinor: 100000 }).expect(400); // tendered required
    await pay(cashier.token, { orderId: ids.order1, methodKind: 'CASH', amountMinor: 100000, amountTenderedMinor: 99999 }).expect(400); // tendered < amount
    await pay(cashier.token, { orderId: ids.order1, methodKind: 'CASH', amountMinor: nums.T1 + 1, amountTenderedMinor: nums.T1 + 1 }).expect(400); // exceeds outstanding
    await pay(cashier.token, { orderId: ids.order1, methodKind: 'CASH', amountMinor: 0, amountTenderedMinor: 0 }).expect(400);
    await pay(cashier.token, { orderId: ids.order1, methodKind: 'BITCOIN', amountMinor: 100, amountTenderedMinor: 100 }).expect(400);
    await pay(cashier.token, { orderId: ids.order1, methodKind: 'BANK_TRANSFER', amountMinor: 100, amountTenderedMinor: 100 }).expect(400); // tendered only for cash
    await pay(cashier.token, { orderId: ghost, methodKind: 'CASH', amountMinor: 100, amountTenderedMinor: 100 }).expect(404);
    // the accountant has payments:create but no open shift → refused
    const noShift = await pay(accountant.token, { orderId: ids.order1, methodKind: 'CASH', amountMinor: 1000, amountTenderedMinor: 1000 }).expect(409);
    expect(noShift.body.message).toMatch(/open a cashier shift/i);
    // nothing has been recorded so far
    expect((await request(srv).get(`${API}/pos/bills/${ids.order1}`).set(bearer(cashier.token)).expect(200)).body.payments).toEqual([]);

    // P1: partial cash payment
    const p1 = await pay(cashier.token, { orderId: ids.order1, methodKind: 'CASH', amountMinor: 100000, amountTenderedMinor: 120000 }).expect(201);
    ids.pay1 = p1.body.id;
    ids.pay1Ref = p1.body.reference;
    expect(p1.body).toMatchObject({
      status: 'COMPLETED',
      methodKind: 'CASH',
      amountMinor: 100000,
      amountTenderedMinor: 120000,
      changeMinor: 20000,
      currency: 'ETB',
      refundedMinor: 0,
      shiftId: ids.shift1,
      verifiedById: cashier.id,
      verifiedSource: 'cashier_confirmation',
      createdById: cashier.id,
      providerId: null,
    });
    expect(p1.body.verifiedAt).toBeTruthy();
    expect(p1.body.reference).toMatch(/^PAY-\d{6}$/);
    expect(p1.body.order).toMatchObject({ id: ids.order1, paidMinor: 100000, totalMinor: nums.T1 });
    expect(p1.body.receipts).toHaveLength(1);
    expect(p1.body.receipts[0]).toMatchObject({ receiptNumber: 'RCP-000001', type: 'PAYMENT', totalMinor: nums.T1 });
    ids.rcp1 = p1.body.receipts[0].id;

    // bill after partial payment: cannot be discounted or split anymore
    let billAfter = await request(srv).get(`${API}/pos/bills/${ids.order1}`).set(bearer(cashier.token)).expect(200);
    expect(billAfter.body).toMatchObject({ paidMinor: 100000, dueMinor: nums.T1 - 100000, isSettled: false, isFullyPaid: false, canDiscount: false, canSplit: false });
    expect(billAfter.body.payments).toHaveLength(1);
    expect(billAfter.body.payments[0]).toMatchObject({ id: ids.pay1, status: 'COMPLETED', methodKind: 'CASH' });

    // P2: settle the remainder, idempotent through the Idempotency-Key header
    const remainder = nums.T1 - 100000;
    const idem = `pay-${uniqueSuffix()}`;
    const p2 = await pay(cashier.token, { orderId: ids.order1, methodKind: 'CASH', amountMinor: remainder, amountTenderedMinor: remainder }, { 'Idempotency-Key': idem }).expect(201);
    ids.pay2 = p2.body.id;
    expect(p2.body).toMatchObject({ status: 'COMPLETED', amountMinor: remainder, amountTenderedMinor: remainder, changeMinor: 0, reference: 'PAY-000002', shiftId: ids.shift1 });
    expect(p2.body.receipts[0]).toMatchObject({ receiptNumber: 'RCP-000002', type: 'PAYMENT', totalMinor: nums.T1 });
    ids.rcp2 = p2.body.receipts[0].id;
    expect(p2.body.order).toMatchObject({ paidMinor: nums.T1 });

    // replaying the same idempotency key returns the same payment and never charges twice
    const replay = await pay(cashier.token, { orderId: ids.order1, methodKind: 'CASH', amountMinor: remainder, amountTenderedMinor: remainder }, { 'Idempotency-Key': idem }).expect(201);
    expect(replay.body.id).toBe(ids.pay2);
    expect((await request(srv).get(`${API}/payments?orderId=${ids.order1}`).set(bearer(cashier.token)).expect(200)).body.total).toBe(2);
    // body key replay works the same way
    const bodyIdem = `body-${uniqueSuffix()}`;
    const bodyFirst = await pay(cashier.token, { orderId: ids.order1, methodKind: 'CASH', amountMinor: 100, amountTenderedMinor: 100, idempotencyKey: bodyIdem }).expect(409); // bill already settled — key is unknown, so it reaches the balance check
    expect(bodyFirst.body.message).toMatch(/already fully paid/i);
    // header/body mismatch and short keys are rejected before anything is recorded
    await pay(cashier.token, { orderId: ids.order1, methodKind: 'CASH', amountMinor: 100, amountTenderedMinor: 100, idempotencyKey: `${idem}-x` }, { 'Idempotency-Key': idem }).expect(400);
    await pay(cashier.token, { orderId: ids.order1, methodKind: 'CASH', amountMinor: 100, amountTenderedMinor: 100 }, { 'Idempotency-Key': 'short' }).expect(400);
    await pay(cashier.token, { orderId: ids.order1, methodKind: 'CASH', amountMinor: 100, amountTenderedMinor: 100, idempotencyKey: 'tiny' }).expect(400);
    // an overpayment on a settled bill is refused
    const overpay = await pay(cashier.token, { orderId: ids.order1, methodKind: 'CASH', amountMinor: 100, amountTenderedMinor: 100 }).expect(409);
    expect(overpay.body.message).toMatch(/already fully paid/i);

    // bill is settled
    billAfter = await request(srv).get(`${API}/pos/bills/${ids.order1}`).set(bearer(cashier.token)).expect(200);
    expect(billAfter.body).toMatchObject({ paidMinor: nums.T1, dueMinor: 0, isSettled: true, isFullyPaid: true, canDiscount: false, canSplit: false });
    expect((await request(srv).get(`${API}/pos/bills?status=settled&branchId=${owner.branchId}`).set(bearer(cashier.token)).expect(200)).body.total).toBe(1);
    expect((await request(srv).get(`${API}/pos/bills?status=open&branchId=${owner.branchId}`).set(bearer(cashier.token)).expect(200)).body.total).toBe(0);

    // completed payments cannot be "verified" again nor cancelled
    const verifyCash = await request(srv).post(`${API}/payments/${ids.pay1}/verify`).set(bearer(accountant.token)).send({ providerReference: 'X-1' }).expect(409);
    expect(verifyCash.body.message).toMatch(/cash payments are confirmed at the till/i);
    await request(srv).post(`${API}/payments/${ids.pay1}/cancel`).set(bearer(cashier.token)).send({}).expect(409);
    await request(srv).post(`${API}/payments/${ids.pay1}/verify`).set(bearer(cashier.token)).send({ providerReference: 'X-1' }).expect(403);

    // payment detail and listing
    const payDetail = await request(srv).get(`${API}/payments/${ids.pay1}`).set(bearer(cashier.token)).expect(200);
    expect(payDetail.body).toMatchObject({ id: ids.pay1, status: 'COMPLETED', reference: p1.body.reference });
    expect(payDetail.body.order.id).toBe(ids.order1);
    expect(payDetail.body.receipts).toHaveLength(1);
    expect(payDetail.body.refunds).toEqual([]);
    const payList = await request(srv).get(`${API}/payments?orderId=${ids.order1}`).set(bearer(accountant.token)).expect(200);
    expect(payList.body.total).toBe(2);
    expect(payList.body.rows.map((r: any) => r.id).sort()).toEqual([ids.pay1, ids.pay2].sort());
    await request(srv).get(`${API}/payments/${ghost}`).set(bearer(cashier.token)).expect(404);

    // immutable receipts
    const receipts = await request(srv).get(`${API}/receipts?orderId=${ids.order1}`).set(bearer(cashier.token)).expect(200);
    expect(receipts.body.total).toBe(2);
    const rcp1 = await request(srv).get(`${API}/receipts/${ids.rcp1}`).set(bearer(cashier.token)).expect(200);
    expect(rcp1.body).toMatchObject({ id: ids.rcp1, receiptNumber: 'RCP-000001', type: 'PAYMENT', orderId: ids.order1, paymentId: ids.pay1, shiftId: ids.shift1, currency: 'ETB', subtotalMinor: 140000, discountMinor: 0, serviceMinor: t1.serviceChargeMinor, taxMinor: t1.taxMinor, totalMinor: nums.T1 });
    expect(rcp1.body.issuedBy).toMatchObject({ id: cashier.id });
    expect(rcp1.body.snapshot).toMatchObject({
      type: 'PAYMENT',
      business: { branch: owner.branchName },
      order: { id: ids.order1, orderNumber: o1.orderNumber, type: 'DINE_IN', table: 'Table 1', status: 'CONFIRMED' },
      totals: { subtotalMinor: 140000, taxMinor: t1.taxMinor, totalMinor: nums.T1, paidMinor: 100000, dueMinor: nums.T1 - 100000 },
      payment: { reference: p1.body.reference, methodKind: 'CASH', methodLabel: 'Cash', amountMinor: 100000, amountTenderedMinor: 120000, changeMinor: 20000, verifiedSource: 'cashier_confirmation' },
    });
    expect(rcp1.body.snapshot.items).toHaveLength(2);
    expect(rcp1.body.snapshot.business.name).toBeTruthy();
    await request(srv).get(`${API}/receipts/${ghost}`).set(bearer(cashier.token)).expect(404);

    // ledger: two PAYMENT credits and one SALE credit — settling the bill in full completed the order
    const payLedger = await request(srv).get(`${API}/finance/ledger?type=PAYMENT&branchId=${owner.branchId}`).set(bearer(accountant.token)).expect(200);
    expect(payLedger.body.total).toBe(2);
    expect(payLedger.body.rows.every((r: any) => r.direction === 'CREDIT' && r.type === 'PAYMENT')).toBe(true);
    expect(payLedger.body.rows.reduce((s: number, r: any) => s + r.amountMinor, 0)).toBe(nums.T1);
    for (const r of payLedger.body.rows) {
      expect(r).toMatchObject({ referenceType: 'payment', shiftId: ids.shift1, branchId: owner.branchId, currency: 'ETB', createdById: cashier.id });
      expect([ids.pay1, ids.pay2]).toContain(r.referenceId);
      expect(r.occurredAt).toBeTruthy();
    }
    expect(p2.body.order).toMatchObject({ paidMinor: nums.T1, status: 'COMPLETED' });
    const saleLedger = await request(srv).get(`${API}/finance/ledger?type=SALE`).set(bearer(accountant.token)).expect(200);
    expect(saleLedger.body.total).toBe(1);
    expect(saleLedger.body.rows[0]).toMatchObject({ direction: 'CREDIT', type: 'SALE', amountMinor: nums.T1, referenceType: 'order', referenceId: ids.order1, branchId: owner.branchId, currency: 'ETB', createdById: cashier.id, shiftId: null });
    expect(saleLedger.body.rows[0].description).toContain(o1.orderNumber);
  });

  // ── Bank transfer (manual verification) ─────────────────────────────────
  it('keeps bank transfers pending until a verifier confirms the transfer reference, and lets pending payments be cancelled', async () => {
    const o2 = await placeOrder([{ menuItemId: ids.doro, quantity: 1 }, { menuItemId: ids.coffee, quantity: 1 }]);
    ids.order2 = o2.id;
    const t2 = bill([{ unitPriceMinor: DORO, quantity: 1 }, { unitPriceMinor: COFFEE, quantity: 1 }]);
    expect(o2.subtotalMinor).toBe(57000);
    expect(o2.totalMinor).toBe(t2.totalMinor);
    nums.T2 = o2.totalMinor;

    const p3 = await pay(cashier.token, { orderId: ids.order2, methodKind: 'BANK_TRANSFER', amountMinor: nums.T2, reference: 'FT-8891' }).expect(201);
    ids.pay3 = p3.body.id;
    expect(p3.body).toMatchObject({ status: 'PENDING', methodKind: 'BANK_TRANSFER', amountMinor: nums.T2, shiftId: ids.shift1, verifiedAt: null, verifiedById: null, verifiedSource: null, amountTenderedMinor: null, changeMinor: null, receipts: [] });
    expect(p3.body.metadata).toMatchObject({ customerReference: 'FT-8891' });
    expect(p3.body.metadata.pendingHint).toMatch(/verify/i);
    expect(p3.body.order.paidMinor).toBe(0);

    // a pending payment does not settle the bill
    let b2 = await request(srv).get(`${API}/pos/bills/${ids.order2}`).set(bearer(cashier.token)).expect(200);
    expect(b2.body).toMatchObject({ paidMinor: 0, dueMinor: nums.T2, isSettled: false });
    expect(b2.body.payments).toHaveLength(1);
    expect(b2.body.payments[0].status).toBe('PENDING');

    // cashiers cannot verify; the verifier must supply the bank reference
    await request(srv).post(`${API}/payments/${ids.pay3}/verify`).set(bearer(cashier.token)).send({ providerReference: 'FT-8891' }).expect(403);
    await request(srv).post(`${API}/payments/${ids.pay3}/verify`).set(bearer(accountant.token)).send({}).expect(400);
    await request(srv).post(`${API}/payments/${ids.pay3}/verify`).set(bearer(accountant.token)).send({ providerReference: 'F' }).expect(400);
    // still pending, nothing collected
    expect((await request(srv).get(`${API}/payments/${ids.pay3}`).set(bearer(accountant.token)).expect(200)).body.status).toBe('PENDING');

    const verified = await request(srv).post(`${API}/payments/${ids.pay3}/verify`).set(bearer(accountant.token)).send({ providerReference: 'FT-8891', note: 'Matched bank statement line 4' }).expect(201);
    expect(verified.body).toMatchObject({
      status: 'COMPLETED',
      verifiedSource: 'provider_verify',
      verifiedById: accountant.id,
      providerReference: 'FT-8891',
      amountMinor: nums.T2,
      shiftId: ids.shift1,
    });
    expect(verified.body.verifiedAt).toBeTruthy();
    expect(verified.body.metadata.verificationNote).toBe('Matched bank statement line 4');
    expect(verified.body.receipts).toHaveLength(1);
    expect(verified.body.receipts[0]).toMatchObject({ receiptNumber: 'RCP-000003', type: 'PAYMENT', totalMinor: nums.T2 });
    expect(verified.body.order).toMatchObject({ paidMinor: nums.T2 });

    // cannot verify twice
    await request(srv).post(`${API}/payments/${ids.pay3}/verify`).set(bearer(accountant.token)).send({ providerReference: 'FT-8891' }).expect(409);

    b2 = await request(srv).get(`${API}/pos/bills/${ids.order2}`).set(bearer(cashier.token)).expect(200);
    expect(b2.body).toMatchObject({ paidMinor: nums.T2, dueMinor: 0, isSettled: true, isFullyPaid: true, canDiscount: false });
    expect((await request(srv).get(`${API}/finance/ledger?type=PAYMENT`).set(bearer(accountant.token)).expect(200)).body.total).toBe(3);

    // second bank transfer: cancelled before verification
    const o3 = await placeOrder([{ menuItemId: ids.coffee, quantity: 1 }]);
    ids.order3 = o3.id;
    await pay(cashier.token, { orderId: ids.order3, methodKind: 'BANK_TRANSFER', amountMinor: 100, amountTenderedMinor: 100 }).expect(400);
    const p4 = await pay(cashier.token, { orderId: ids.order3, methodKind: 'BANK_TRANSFER', amountMinor: o3.totalMinor, reference: 'FT-0002' }).expect(201);
    ids.pay4 = p4.body.id;
    expect(p4.body.status).toBe('PENDING');

    const cancelled = await request(srv).post(`${API}/payments/${ids.pay4}/cancel`).set(bearer(cashier.token)).send({ reason: 'Transfer never arrived' }).expect(201);
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', failureReason: 'Transfer never arrived', amountMinor: o3.totalMinor });
    await request(srv).post(`${API}/payments/${ids.pay4}/verify`).set(bearer(accountant.token)).send({ providerReference: 'FT-0002' }).expect(409);
    await request(srv).post(`${API}/payments/${ids.pay4}/cancel`).set(bearer(cashier.token)).send({}).expect(409);

    const b3 = await request(srv).get(`${API}/pos/bills/${ids.order3}`).set(bearer(cashier.token)).expect(200);
    expect(b3.body).toMatchObject({ paidMinor: 0, dueMinor: o3.totalMinor, isSettled: false });
    expect(b3.body.payments).toHaveLength(1);
    expect(b3.body.payments[0].status).toBe('CANCELLED');

    // cancelled orders cannot take payments
    await request(srv).patch(`${API}/orders/${ids.order3}/status`).set(bearer(owner.accessToken)).send({ status: 'CANCELLED', note: 'Guest left' }).expect(200);
    const payCancelled = await pay(cashier.token, { orderId: ids.order3, methodKind: 'CASH', amountMinor: 100, amountTenderedMinor: 100 }).expect(409);
    expect(payCancelled.body.message).toMatch(/cancelled orders cannot be paid/i);
    // a cancelled order is not a bill anymore
    expect((await request(srv).get(`${API}/pos/bills?status=open&branchId=${owner.branchId}`).set(bearer(cashier.token)).expect(200)).body.rows.map((r: any) => r.id)).not.toContain(ids.order3);
  });

  // ── External providers & webhooks ───────────────────────────────────────
  it('gates external payment methods on provider configuration and completes them only through signed, deduplicated webhooks', async () => {
    const o4 = await placeOrder([{ menuItemId: ids.tibs, quantity: 1 }]);
    ids.order4 = o4.id;
    nums.T4 = o4.totalMinor;
    expect(o4.subtotalMinor).toBe(50000);
    expect(o4.totalMinor).toBe(bill([{ unitPriceMinor: TIBS, quantity: 1 }]).totalMinor);

    // Telebirr is not configured for this business yet
    const blocked = await pay(cashier.token, { orderId: ids.order4, methodKind: 'TELEBIRR', amountMinor: o4.totalMinor }).expect(409);
    expect(blocked.body.message).toMatch(/not configured/i);
    const blockedCard = await pay(cashier.token, { orderId: ids.order4, methodKind: 'CARD', amountMinor: o4.totalMinor }).expect(409);
    expect(blockedCard.body.message).toMatch(/card is not configured/i);
    expect((await request(srv).get(`${API}/payments?orderId=${ids.order4}`).set(bearer(accountant.token)).expect(200)).body.total).toBe(0);

    // provider catalogue
    const providers = await request(srv).get(`${API}/payments/providers`).set(bearer(owner.accessToken)).expect(200);
    expect(providers.body.map((p: any) => p.code)).toEqual(['CASH', 'BANK_TRANSFER', 'TELEBIRR', 'CBE_BIRR', 'CARD']);
    const byCode = (list: any[], code: string) => list.find((p: any) => p.code === code);
    expect(byCode(providers.body, 'CASH')).toMatchObject({ label: 'Cash', mode: 'CASH', isBuiltIn: true, isEnabled: true, isConfigured: true, available: true, webhookPath: null });
    expect(byCode(providers.body, 'BANK_TRANSFER')).toMatchObject({ label: 'Bank transfer', mode: 'MANUAL', isBuiltIn: true, isEnabled: true, isConfigured: true, available: true, webhookPath: null });
    expect(byCode(providers.body, 'TELEBIRR')).toMatchObject({ label: 'Telebirr', mode: 'EXTERNAL', isBuiltIn: false, isEnabled: false, isConfigured: false, available: false, hasCredentials: false, hasWebhookSecret: false, webhookSecretSet: false, webhookPath: null });
    expect(byCode(providers.body, 'TELEBIRR').availabilityReason).toMatch(/not configured/i);
    expect(byCode(providers.body, 'CBE_BIRR').available).toBe(false);
    expect(byCode(providers.body, 'CARD').available).toBe(false);

    // provider update validation
    await request(srv).put(`${API}/payments/providers/CASH`).set(bearer(owner.accessToken)).send({ isEnabled: false }).expect(400);
    await request(srv).put(`${API}/payments/providers/NOPE`).set(bearer(owner.accessToken)).send({ isEnabled: true }).expect(404);
    await request(srv).put(`${API}/payments/providers/BANK_TRANSFER`).set(bearer(owner.accessToken)).send({ webhookSecret: 'whsec_bank_transfer_secret_123' }).expect(400);
    await request(srv).put(`${API}/payments/providers/TELEBIRR`).set(bearer(cashier.token)).send({ isEnabled: true }).expect(403);
    await request(srv).put(`${API}/payments/providers/TELEBIRR`).set(bearer(waiter.token)).send({ isEnabled: true }).expect(403);
    await request(srv).put(`${API}/payments/providers/TELEBIRR`).set(bearer(owner.accessToken)).send({ credentials: { appId: 'aurevia-demo', apiKey: { nested: true } } }).expect(400);
    await request(srv).put(`${API}/payments/providers/TELEBIRR`).set(bearer(owner.accessToken)).send({ webhookSecret: 'too-short' }).expect(400);

    // step 1: enable + credentials — still unavailable until a webhook signing secret exists
    const apiKey = 'tb_live_key_9f8e7d6c5b4a';
    const step1 = await request(srv).put(`${API}/payments/providers/TELEBIRR`).set(bearer(owner.accessToken)).send({ isEnabled: true, credentials: { appId: 'aurevia-demo', apiKey }, config: { shortCode: '8877' } }).expect(200);
    expect(step1.body).toMatchObject({ code: 'TELEBIRR', isEnabled: true, hasCredentials: true, hasWebhookSecret: false, webhookSecretSet: false, isConfigured: false, available: false, isBuiltIn: false, config: { shortCode: '8877' } });
    expect(step1.body.availabilityReason).toMatch(/webhook signing secret/i);
    expect(step1.body.webhookPath).toMatch(/^\/api\/v1\/payments\/webhooks\/telebirr\/[A-Za-z0-9_-]+$/);
    expect(JSON.stringify(step1.body)).not.toContain(apiKey);
    expect(step1.body.credentials).toBeUndefined();
    expect(step1.body.webhookSecret).toBeUndefined();

    const blocked2 = await pay(cashier.token, { orderId: ids.order4, methodKind: 'TELEBIRR', amountMinor: o4.totalMinor }).expect(409);
    expect(blocked2.body.message).toMatch(/webhook signing secret/i);

    // step 2: webhook signing secret → available (the secret is write-only)
    const secret = 'whsec_telebirr_test_secret_0123456789';
    const step2 = await request(srv).put(`${API}/payments/providers/TELEBIRR`).set(bearer(owner.accessToken)).send({ webhookSecret: secret }).expect(200);
    expect(step2.body).toMatchObject({ code: 'TELEBIRR', available: true, isEnabled: true, isConfigured: true, hasCredentials: true, hasWebhookSecret: true, webhookSecretSet: true, availabilityReason: null });
    expect(step2.body.webhookPath).toBe(step1.body.webhookPath);
    const pathJson = JSON.stringify(step2.body);
    expect(pathJson).not.toContain(secret);
    expect(pathJson).not.toContain(apiKey);
    ids.webhookPath = step2.body.webhookPath;
    const hmac = (raw: string) => createHmac('sha256', secret).update(raw).digest('hex');

    // only finance managers see webhook URLs; everyone with payments:read sees availability
    const cashierView = await request(srv).get(`${API}/payments/providers`).set(bearer(cashier.token)).expect(200);
    expect(byCode(cashierView.body, 'TELEBIRR')).toMatchObject({ available: true, webhookPath: null });
    expect(JSON.stringify(cashierView.body)).not.toContain(secret);
    // bank transfer can be disabled (its runtime row did not exist yet)
    const bankOff = await request(srv).put(`${API}/payments/providers/BANK_TRANSFER`).set(bearer(owner.accessToken)).send({ isEnabled: false }).expect(200);
    expect(bankOff.body).toMatchObject({ code: 'BANK_TRANSFER', available: false, isEnabled: false });
    const bankBlocked = await pay(cashier.token, { orderId: ids.order4, methodKind: 'BANK_TRANSFER', amountMinor: 100 }).expect(409);
    expect(bankBlocked.body.message).toMatch(/disabled/i);
    const bankOn = await request(srv).put(`${API}/payments/providers/BANK_TRANSFER`).set(bearer(owner.accessToken)).send({ isEnabled: true }).expect(200);
    expect(bankOn.body).toMatchObject({ code: 'BANK_TRANSFER', available: true, isEnabled: true });

    // telebirr payment: PENDING, linked to the provider row and the cashier's shift
    const p5 = await pay(cashier.token, { orderId: ids.order4, methodKind: 'TELEBIRR', amountMinor: o4.totalMinor, reference: '0911223344' }).expect(201);
    ids.pay5 = p5.body.id;
    expect(p5.body).toMatchObject({ status: 'PENDING', methodKind: 'TELEBIRR', amountMinor: o4.totalMinor, shiftId: ids.shift1, verifiedAt: null, verifiedSource: null, verifiedById: null, receipts: [] });
    expect(p5.body.providerId).toBeTruthy();
    expect(p5.body.provider).toMatchObject({ code: 'TELEBIRR', kind: 'MOBILE_MONEY' });
    expect(p5.body.metadata.customerReference).toBe('0911223344');
    expect(p5.body.metadata.pendingHint).toMatch(/webhook/i);
    expect(p5.body.reference).toBe('PAY-000005');
    expect(p5.body.order.paidMinor).toBe(0);

    // manual verification is impossible for external methods, even for the owner
    const manual = await request(srv).post(`${API}/payments/${ids.pay5}/verify`).set(bearer(owner.accessToken)).send({ providerReference: 'TB-1' }).expect(409);
    expect(manual.body.message).toMatch(/webhook/i);
    const billPending = await request(srv).get(`${API}/pos/bills/${ids.order4}`).set(bearer(cashier.token)).expect(200);
    expect(billPending.body).toMatchObject({ dueMinor: nums.T4, isSettled: false });
    expect(billPending.body.payments[0].status).toBe('PENDING');

    // webhook URL must match the provider code AND the secret key
    const key = ids.webhookPath.split('/').pop() as string;
    expect(ids.webhookPath).toBe(`${API}/payments/webhooks/telebirr/${key}`);
    const wrongKeyBody = JSON.stringify({ eventId: 'evt-nokey-1', eventType: 'payment.completed', data: { reference: p5.body.reference } });
    await request(srv).post(`${API}/payments/webhooks/telebirr/not-a-real-key`).set('Content-Type', 'application/json').send(wrongKeyBody).expect(404);
    await request(srv).post(`${API}/payments/webhooks/cbe_birr/${key}`).set('Content-Type', 'application/json').send(wrongKeyBody).expect(404);
    await request(srv).post(`${API}/payments/webhooks/bitcoin/${key}`).set('Content-Type', 'application/json').send(wrongKeyBody).expect(404);

    // invalid or missing signature is refused and changes nothing
    const badSigBody = JSON.stringify({ eventId: 'evt-bad-sig-1', eventType: 'payment.completed', data: { reference: p5.body.reference } });
    await hook(badSigBody, 'deadbeef'.repeat(8)).expect(401);
    await hook(badSigBody).expect(401);
    await hook(badSigBody, hmac(badSigBody).replace(/.$/, (ch) => (ch === '0' ? '1' : '0'))).expect(401);

    // signed but wrong amount → rejected, payment stays pending
    const mismatchBody = JSON.stringify({ eventId: 'evt-amount-mismatch-1', eventType: 'payment.completed', data: { reference: p5.body.reference, amountMinor: o4.totalMinor + 1, currency: 'ETB' } });
    const mismatchRes = await hook(mismatchBody, hmac(mismatchBody)).expect(400);
    expect(mismatchRes.body.message).toMatch(/amount does not match/i);
    // signed but wrong currency → rejected
    const currencyBody = JSON.stringify({ eventId: 'evt-currency-mismatch-1', eventType: 'payment.completed', data: { reference: p5.body.reference, currency: 'USD' } });
    await hook(currencyBody, hmac(currencyBody)).expect(400);
    expect((await request(srv).get(`${API}/payments/${ids.pay5}`).set(bearer(cashier.token)).expect(200)).body.status).toBe('PENDING');

    // valid signed completion
    const completedBody = JSON.stringify({ eventId: 'evt-telebirr-001', eventType: 'payment.completed', data: { reference: p5.body.reference, providerTransactionId: 'TB-778899', amountMinor: o4.totalMinor, currency: 'ETB' } });
    const processed = await hook(completedBody, hmac(completedBody)).expect(200);
    expect(processed.body).toEqual({ received: true, status: 'PROCESSED' });
    const paid = await request(srv).get(`${API}/payments/${ids.pay5}`).set(bearer(cashier.token)).expect(200);
    expect(paid.body).toMatchObject({ status: 'COMPLETED', verifiedSource: 'webhook', verifiedById: null, providerTransactionId: 'TB-778899', shiftId: ids.shift1, amountMinor: nums.T4 });
    expect(typeof paid.body.verifiedAt).toBe('string');
    expect(paid.body.metadata.webhookEventId).toBeTruthy();
    expect(paid.body.metadata.providerCode).toBe('TELEBIRR');
    expect(paid.body.receipts).toHaveLength(1);
    expect(paid.body.receipts[0]).toMatchObject({ type: 'PAYMENT', totalMinor: nums.T4 });
    expect(paid.body.receipts[0].receiptNumber).toMatch(/^RCP-\d{6}$/);
    expect(paid.body.order).toMatchObject({ paidMinor: nums.T4 });
    ids.rcpTele = paid.body.receipts[0].id;
    const bill4 = await request(srv).get(`${API}/pos/bills/${ids.order4}`).set(bearer(cashier.token)).expect(200);
    expect(bill4.body).toMatchObject({ dueMinor: 0, isSettled: true, isFullyPaid: true });

    // the same delivery (same eventId) is acknowledged but never processed twice
    const dup = await hook(completedBody, hmac(completedBody)).expect(200);
    expect(dup.body).toEqual({ received: true, duplicate: true });
    // a brand-new completion event for an already completed payment does not double-count
    const againBody = JSON.stringify({ eventId: 'evt-telebirr-002', eventType: 'payment.completed', data: { reference: p5.body.reference, providerTransactionId: 'TB-778899-DUP' } });
    const again = await hook(againBody, hmac(againBody)).expect(200);
    expect(again.body).toEqual({ received: true, status: 'PROCESSED' });
    const paidAgain = await request(srv).get(`${API}/payments/${ids.pay5}`).set(bearer(cashier.token)).expect(200);
    expect(paidAgain.body.order.paidMinor).toBe(nums.T4);
    expect(paidAgain.body.refundedMinor).toBe(0);
    expect(paidAgain.body.providerTransactionId).toBe('TB-778899');
    expect(paidAgain.body.receipts).toHaveLength(1);
    expect((await request(srv).get(`${API}/finance/ledger?type=PAYMENT`).set(bearer(accountant.token)).expect(200)).body.total).toBe(4);

    // unknown reference and unhandled event types are acknowledged and ignored
    const unknownBody = JSON.stringify({ eventId: 'evt-unknown-ref-1', eventType: 'payment.completed', data: { reference: 'PAY-999999' } });
    const unknownRes = await hook(unknownBody, hmac(unknownBody)).expect(200);
    expect(unknownRes.body).toEqual({ received: true, ignored: true });
    const unhandledBody = JSON.stringify({ eventId: 'evt-unhandled-1', eventType: 'settlement.adjusted', data: { reference: p5.body.reference } });
    const unhandledRes = await hook(unhandledBody, hmac(unhandledBody)).expect(200);
    expect(unhandledRes.body).toEqual({ received: true, ignored: true });

    // webhook without eventId is rejected; without reference it is rejected
    const noEventId = JSON.stringify({ eventType: 'payment.completed', data: { reference: p5.body.reference } });
    await hook(noEventId, hmac(noEventId)).expect(400);
    const noRef = JSON.stringify({ eventId: 'evt-no-ref-1', eventType: 'payment.completed', data: {} });
    const noRefRes = await hook(noRef, hmac(noRef)).expect(400);
    expect(noRefRes.body.message).toMatch(/reference is required/i);

    // payment.failed flow
    const o4b = await placeOrder([{ menuItemId: ids.coffee, quantity: 1 }]);
    ids.order4b = o4b.id;
    const p6 = await pay(cashier.token, { orderId: ids.order4b, methodKind: 'TELEBIRR', amountMinor: o4b.totalMinor }).expect(201);
    ids.pay6 = p6.body.id;
    expect(p6.body.status).toBe('PENDING');
    const failedBody = JSON.stringify({ eventId: 'evt-telebirr-fail-1', eventType: 'payment.failed', data: { reference: p6.body.reference, reason: 'Insufficient balance' } });
    const failedRes = await hook(failedBody, hmac(failedBody)).expect(200);
    expect(failedRes.body).toEqual({ received: true, status: 'PROCESSED' });
    const failedPay = await request(srv).get(`${API}/payments/${ids.pay6}`).set(bearer(cashier.token)).expect(200);
    expect(failedPay.body).toMatchObject({ status: 'FAILED', failureReason: 'Insufficient balance', amountMinor: o4b.totalMinor });
    expect(failedPay.body.order.paidMinor).toBe(0);
    // a failed payment cannot be verified or cancelled manually
    await request(srv).post(`${API}/payments/${ids.pay6}/verify`).set(bearer(owner.accessToken)).send({ providerReference: 'TB-2' }).expect(409);
    await request(srv).post(`${API}/payments/${ids.pay6}/cancel`).set(bearer(cashier.token)).send({}).expect(409);

    // a late completion for a failed payment is rejected and leaves it failed
    const lateBody = JSON.stringify({ eventId: 'evt-telebirr-late-1', eventType: 'payment.completed', data: { reference: p6.body.reference } });
    const lateRes = await hook(lateBody, hmac(lateBody)).expect(409);
    expect(lateRes.body.message).toMatch(/cannot be completed/i);
    const stillFailed = await request(srv).get(`${API}/payments/${ids.pay6}`).set(bearer(cashier.token)).expect(200);
    expect(stillFailed.body.status).toBe('FAILED');
    expect(stillFailed.body.order.paidMinor).toBe(0);
    expect(stillFailed.body.receipts).toEqual([]);
    // a failure reported for an already completed payment is ignored
    const lateFailBody = JSON.stringify({ eventId: 'evt-telebirr-fail-late-1', eventType: 'payment.failed', data: { reference: p5.body.reference, reason: 'Too late' } });
    const lateFailRes = await hook(lateFailBody, hmac(lateFailBody)).expect(200);
    expect(lateFailRes.body).toEqual({ received: true, status: 'PROCESSED' });
    expect((await request(srv).get(`${API}/payments/${ids.pay5}`).set(bearer(cashier.token)).expect(200)).body.status).toBe('COMPLETED');

    // the order behind the failed payment is still unpaid and is cancelled cleanly
    const bill4b = await request(srv).get(`${API}/pos/bills/${ids.order4b}`).set(bearer(cashier.token)).expect(200);
    expect(bill4b.body).toMatchObject({ dueMinor: o4b.totalMinor, isSettled: false });
    await request(srv).patch(`${API}/orders/${ids.order4b}/status`).set(bearer(owner.accessToken)).send({ status: 'CANCELLED', note: 'Payment failed — guest left' }).expect(200);
    // cash payments still settle a bill through webhook-free flow
    expect(ids.rcpTele).toBeTruthy();
  });

  // ── Discounts ───────────────────────────────────────────────────────────
  it('recalculates bill totals, per-line tax and service charge server-side when a discount is applied, and locks discounts after payment', async () => {
    const o5 = await placeOrder([{ menuItemId: ids.doro, quantity: 1 }, { menuItemId: ids.tibs, quantity: 1 }]);
    ids.order5 = o5.id;
    const base = bill([{ unitPriceMinor: DORO, quantity: 1 }, { unitPriceMinor: TIBS, quantity: 1 }]);
    expect(o5).toMatchObject({ subtotalMinor: 95000, discountMinor: 0, taxMinor: base.taxMinor, totalMinor: base.totalMinor });

    // pos:discount is held by the owner, managers and cashiers — not by accountants or waiters
    await request(srv).post(`${API}/pos/bills/${ids.order5}/discount`).set(bearer(accountant.token)).send({ amountMinor: 5000, reason: 'Loyalty regular' }).expect(403);
    await request(srv).post(`${API}/pos/bills/${ids.order5}/discount`).set(bearer(waiter.token)).send({ amountMinor: 5000, reason: 'Loyalty regular' }).expect(403);

    // validation
    const noReason = await request(srv).post(`${API}/pos/bills/${ids.order5}/discount`).set(bearer(owner.accessToken)).send({ amountMinor: 5000 }).expect(400);
    expect(noReason.body.message).toMatch(/reason is required/i);
    await request(srv).post(`${API}/pos/bills/${ids.order5}/discount`).set(bearer(owner.accessToken)).send({ amountMinor: 5000, reason: 'ab' }).expect(400);
    await request(srv).post(`${API}/pos/bills/${ids.order5}/discount`).set(bearer(owner.accessToken)).send({ amountMinor: 95001, reason: 'Too generous' }).expect(400);
    await request(srv).post(`${API}/pos/bills/${ids.order5}/discount`).set(bearer(owner.accessToken)).send({ amountMinor: -5, reason: 'Negative' }).expect(400);
    await request(srv).post(`${API}/pos/bills/00000000-0000-4000-8000-000000000000/discount`).set(bearer(owner.accessToken)).send({ amountMinor: 100, reason: 'Ghost bill' }).expect(404);
    // nothing changed
    expect((await request(srv).get(`${API}/pos/bills/${ids.order5}`).set(bearer(cashier.token)).expect(200)).body).toMatchObject({ discountMinor: 0, discountReason: null, totalMinor: base.totalMinor });

    // apply a 5,000 santim discount (cashier holds pos:discount): tax is recomputed on the discounted net base and allocated per line
    const discounted = await request(srv).post(`${API}/pos/bills/${ids.order5}/discount`).set(bearer(cashier.token)).send({ amountMinor: 5000, reason: 'Loyalty regular' }).expect(201);
    const exp = bill([{ unitPriceMinor: DORO, quantity: 1 }, { unitPriceMinor: TIBS, quantity: 1 }], 5000);
    expect(discounted.body).toMatchObject({ subtotalMinor: 95000, discountMinor: 5000, discountReason: 'Loyalty regular', serviceChargeMinor: exp.serviceChargeMinor, taxMinor: exp.taxMinor, totalMinor: exp.totalMinor, dueMinor: exp.totalMinor, paidMinor: 0, canDiscount: true, canSplit: false });
    expect(exp.totalMinor).toBe(95000 - 5000 + exp.taxMinor);
    expect(exp.taxMinor).toBeLessThan(base.taxMinor);
    expect(discounted.body.items).toHaveLength(2);
    const doroLine = discounted.body.items.find((i: any) => i.nameSnapshot === 'Doro Wat');
    const tibsLine = discounted.body.items.find((i: any) => i.nameSnapshot === 'Beef Tibs');
    expect(doroLine).toMatchObject({ quantity: 1, taxMinor: exp.lineTaxes[0], taxRateBps: taxBps });
    expect(tibsLine).toMatchObject({ quantity: 1, taxMinor: exp.lineTaxes[1], taxRateBps: taxBps });
    expect(doroLine.lineTotalMinor).toBe(doroLine.lineSubtotalMinor + doroLine.taxMinor);
    expect(tibsLine.lineTotalMinor).toBe(tibsLine.lineSubtotalMinor + tibsLine.taxMinor);
    // line totals carry the line subtotal plus the post-discount line tax; the bill-level discount is applied to the bill total
    expect(doroLine.lineTotalMinor + tibsLine.lineTotalMinor).toBe(exp.totalMinor + exp.discountMinor);
    expect(discounted.body.items.reduce((s: number, i: any) => s + i.taxMinor, 0)).toBe(exp.taxMinor);
    // a discounted bill cannot be split
    const splitDiscounted = await request(srv).post(`${API}/pos/bills/${ids.order5}/split`).set(bearer(cashier.token)).send({ items: [{ orderItemId: doroLine.id, quantity: 1 }] }).expect(409);
    expect(splitDiscounted.body.message).toMatch(/discount/i);

    // clearing the discount restores the original totals (zero needs no reason)
    const cleared = await request(srv).post(`${API}/pos/bills/${ids.order5}/discount`).set(bearer(cashier.token)).send({ amountMinor: 0 }).expect(201);
    expect(cleared.body).toMatchObject({ subtotalMinor: 95000, discountMinor: 0, discountReason: null, serviceChargeMinor: base.serviceChargeMinor, taxMinor: base.taxMinor, totalMinor: base.totalMinor });
    expect(cleared.body.items.find((i: any) => i.nameSnapshot === 'Doro Wat').taxMinor).toBe(base.lineTaxes[0]);

    // re-apply the discount for the rest of the run
    const reApplied = await request(srv).post(`${API}/pos/bills/${ids.order5}/discount`).set(bearer(cashier.token)).send({ amountMinor: 5000, reason: 'Loyalty regular' }).expect(201);
    expect(reApplied.body).toMatchObject({ discountMinor: 5000, discountReason: 'Loyalty regular', taxMinor: exp.taxMinor, totalMinor: exp.totalMinor });
    nums.T5 = reApplied.body.totalMinor;
    nums.tax5 = reApplied.body.taxMinor;

    // once any payment exists, the bill can no longer be discounted
    const late = await request(srv).post(`${API}/pos/bills/${ids.order1}/discount`).set(bearer(owner.accessToken)).send({ amountMinor: 1000, reason: 'Too late' }).expect(409);
    expect(late.body.message).toMatch(/before any payment/i);
    // and a cancelled bill can't be discounted either
    await request(srv).post(`${API}/pos/bills/${ids.order3}/discount`).set(bearer(owner.accessToken)).send({ amountMinor: 100, reason: 'Cancelled bill' }).expect(409);
  });

  // ── Split bill ──────────────────────────────────────────────────────────
  it('splits selected item quantities onto a new bill, recalculates both bills and keeps kitchen tickets intact', async () => {
    const o6 = await placeOrder([{ menuItemId: ids.doro, quantity: 2 }, { menuItemId: ids.tibs, quantity: 1 }, { menuItemId: ids.coffee, quantity: 1 }]);
    ids.order6 = o6.id;
    const before = bill([{ unitPriceMinor: DORO, quantity: 2 }, { unitPriceMinor: TIBS, quantity: 1 }, { unitPriceMinor: COFFEE, quantity: 1 }]);
    expect(o6).toMatchObject({ subtotalMinor: 152000, totalMinor: before.totalMinor, status: 'CONFIRMED', source: 'WAITER', waiterId: waiter.id, type: 'TAKEAWAY' });

    const doroItem = o6.items.find((i: any) => i.nameSnapshot === 'Doro Wat');
    const tibsItem = o6.items.find((i: any) => i.nameSnapshot === 'Beef Tibs');
    const coffeeItem = o6.items.find((i: any) => i.nameSnapshot === 'Iced Coffee');
    const origDetailBefore = await request(srv).get(`${API}/orders/${ids.order6}`).set(bearer(owner.accessToken)).expect(200);
    expect(origDetailBefore.body.kitchenTickets).toHaveLength(1);
    expect(origDetailBefore.body.kitchenTickets[0].items).toHaveLength(3);

    // validation & permissions
    await request(srv).post(`${API}/pos/bills/${ids.order6}/split`).set(bearer(accountant.token)).send({ items: [{ orderItemId: doroItem.id, quantity: 1 }] }).expect(403);
    await request(srv).post(`${API}/pos/bills/${ids.order6}/split`).set(bearer(cashier.token)).send({ items: [] }).expect(400);
    await request(srv).post(`${API}/pos/bills/${ids.order6}/split`).set(bearer(cashier.token)).send({ items: [{ orderItemId: doroItem.id, quantity: 3 }] }).expect(400);
    await request(srv).post(`${API}/pos/bills/${ids.order6}/split`).set(bearer(cashier.token)).send({ items: [{ orderItemId: doroItem.id, quantity: 0 }] }).expect(400);
    await request(srv).post(`${API}/pos/bills/${ids.order6}/split`).set(bearer(cashier.token)).send({ items: [{ orderItemId: ghost, quantity: 1 }] }).expect(400);
    const everything = await request(srv)
      .post(`${API}/pos/bills/${ids.order6}/split`)
      .set(bearer(cashier.token))
      .send({ items: [{ orderItemId: doroItem.id, quantity: 2 }, { orderItemId: tibsItem.id, quantity: 1 }, { orderItemId: coffeeItem.id, quantity: 1 }] })
      .expect(400);
    expect(everything.body.message).toMatch(/leave at least one item/i);
    // paid bills and discounted bills cannot be split
    const paidSplit = await request(srv).post(`${API}/pos/bills/${ids.order1}/split`).set(bearer(cashier.token)).send({ items: [{ orderItemId: ghost, quantity: 1 }] }).expect(409);
    expect(paidSplit.body.message).toMatch(/payments have already been recorded/i);
    await request(srv).post(`${API}/pos/bills/${ghost}/split`).set(bearer(cashier.token)).send({ items: [{ orderItemId: ghost, quantity: 1 }] }).expect(404);
    // nothing was created by the failed attempts
    expect((await request(srv).get(`${API}/orders/${ids.order6}`).set(bearer(owner.accessToken)).expect(200)).body.items).toHaveLength(3);

    // move 1× Doro Wat + 1× Iced Coffee to a new bill
    const split = await request(srv).post(`${API}/pos/bills/${ids.order6}/split`).set(bearer(cashier.token)).send({ items: [{ orderItemId: doroItem.id, quantity: 1 }, { orderItemId: coffeeItem.id, quantity: 1 }] }).expect(201);
    const orig = split.body.original;
    const part = split.body.split;
    ids.order6Split = part.id;
    nums.T6orig = orig.totalMinor;
    nums.T6split = part.totalMinor;

    // original bill: Doro ×1 + Tibs ×1 remain
    const origExp = bill([{ unitPriceMinor: DORO, quantity: 1 }, { unitPriceMinor: TIBS, quantity: 1 }]);
    expect(orig).toMatchObject({ id: ids.order6, subtotalMinor: 95000, discountMinor: 0, taxMinor: origExp.taxMinor, totalMinor: origExp.totalMinor, dueMinor: origExp.totalMinor, isSettled: false, canSplit: true });
    expect(orig.items).toHaveLength(2);
    expect(orig.items.find((i: any) => i.nameSnapshot === 'Doro Wat').quantity).toBe(1);
    expect(orig.items.find((i: any) => i.nameSnapshot === 'Beef Tibs').quantity).toBe(1);
    expect(orig.items.find((i: any) => i.nameSnapshot === 'Iced Coffee')).toBeUndefined();
    expect(orig.items.find((i: any) => i.nameSnapshot === 'Doro Wat').taxMinor).toBe(origExp.lineTaxes[0]);
    expect(orig.items.find((i: any) => i.nameSnapshot === 'Beef Tibs').taxMinor).toBe(origExp.lineTaxes[1]);
    expect(orig.items.reduce((s: number, i: any) => s + i.lineTotalMinor, 0)).toBe(origExp.totalMinor);

    // new bill: Doro ×1 + Iced Coffee ×1, same table/type/source/status/waiter, flagged as a split
    const partExp = bill([{ unitPriceMinor: DORO, quantity: 1 }, { unitPriceMinor: COFFEE, quantity: 1 }]);
    expect(part.id).not.toBe(ids.order6);
    expect(part.orderNumber).toMatch(/^ORD-\d{6}$/);
    expect(part.orderNumber).not.toBe(o6.orderNumber);
    expect(part).toMatchObject({ status: 'CONFIRMED', type: 'TAKEAWAY', source: 'WAITER', branchId: owner.branchId, tableId: null, waiterId: waiter.id, createdById: cashier.id, notes: `Split from ${o6.orderNumber}`, currency: 'ETB', paidMinor: 0, refundedMinor: 0, discountMinor: 0, subtotalMinor: 57000, taxMinor: partExp.taxMinor, totalMinor: partExp.totalMinor, dueMinor: partExp.totalMinor, isSettled: false, canDiscount: true, canSplit: true });
    expect(part.items).toHaveLength(2);
    expect(part.items.map((i: any) => i.nameSnapshot).sort()).toEqual(['Doro Wat', 'Iced Coffee']);
    expect(part.items.find((i: any) => i.nameSnapshot === 'Doro Wat').quantity).toBe(1);
    expect(part.items.find((i: any) => i.nameSnapshot === 'Iced Coffee').quantity).toBe(1);
    expect(part.items.find((i: any) => i.nameSnapshot === 'Doro Wat').taxMinor).toBe(partExp.lineTaxes[0]);
    expect(part.items.find((i: any) => i.nameSnapshot === 'Iced Coffee').taxMinor).toBe(partExp.lineTaxes[1]);
    expect(part.items.reduce((s: number, i: any) => s + i.lineTotalMinor, 0)).toBe(partExp.totalMinor);
    expect(part.payments).toEqual([]);
    expect(part.receipts).toEqual([]);
    // the two bills add up to the pre-split total (rounding of the per-line allocation aside)
    expect(Math.abs(orig.taxMinor + part.taxMinor - before.taxMinor)).toBeLessThanOrEqual(1);
    expect(origExp.totalMinor + partExp.totalMinor).toBeLessThanOrEqual(before.totalMinor);
    expect(before.totalMinor - (origExp.totalMinor + partExp.totalMinor)).toBeLessThanOrEqual(1);

    // the split bill was not sent to the kitchen; the original ticket is untouched
    const partDetail = await request(srv).get(`${API}/orders/${part.id}`).set(bearer(owner.accessToken)).expect(200);
    expect(partDetail.body.kitchenTickets).toHaveLength(0);
    const origDetailAfter = await request(srv).get(`${API}/orders/${ids.order6}`).set(bearer(owner.accessToken)).expect(200);
    expect(origDetailAfter.body.kitchenTickets).toHaveLength(1);
    expect(origDetailAfter.body.kitchenTickets[0].items).toHaveLength(3);
    expect(origDetailAfter.body.kitchenTickets[0].items.map((i: any) => i.nameSnapshot)).toEqual(expect.arrayContaining(['Doro Wat', 'Beef Tibs', 'Iced Coffee']));

    // both bills appear individually in the POS list and can be settled independently
    const openBills = await request(srv).get(`${API}/pos/bills?branchId=${owner.branchId}&status=open&pageSize=50`).set(bearer(cashier.token)).expect(200);
    const openIds = openBills.body.rows.map((r: any) => r.id);
    expect(openIds).toEqual(expect.arrayContaining([ids.order6, part.id, ids.order5]));
    const rowPart = openBills.body.rows.find((r: any) => r.id === part.id);
    expect(rowPart).toMatchObject({ dueMinor: partExp.totalMinor, isSettled: false, itemCount: 2, paymentCount: 0, orderNumber: part.orderNumber });
    // a kitchen ticket is not created for the split bill when it is confirmed again
    expect(partDetail.body.status).toBe('CONFIRMED');
  });

  // ── Refunds ─────────────────────────────────────────────────────────────
  it('enforces maker-checker refunds: cash is paid from the processor’s open shift, non-cash needs a provider reversal reference', async () => {
    // cashier cannot request refunds (no pos:refund)
    await request(srv).post(`${API}/refunds`).set(bearer(cashier.token)).send({ paymentId: ids.pay1, amountMinor: 1000, reason: 'Not allowed' }).expect(403);
    await request(srv).post(`${API}/refunds`).set(bearer(waiter.token)).send({ paymentId: ids.pay1, amountMinor: 1000, reason: 'Not allowed' }).expect(403);

    // validation
    await request(srv).post(`${API}/refunds`).set(bearer(accountant.token)).send({ paymentId: ids.pay1, amountMinor: 0, reason: 'Zero refund' }).expect(400);
    await request(srv).post(`${API}/refunds`).set(bearer(accountant.token)).send({ paymentId: ids.pay1, amountMinor: 100, reason: 'no' }).expect(400);
    await request(srv).post(`${API}/refunds`).set(bearer(accountant.token)).send({ paymentId: ids.pay1, amountMinor: 100001, reason: 'Too big refund' }).expect(400);
    await request(srv).post(`${API}/refunds`).set(bearer(accountant.token)).send({ paymentId: ghost, amountMinor: 100, reason: 'Ghost payment' }).expect(404);
    // only completed payments are refundable (cancelled / failed are not)
    await request(srv).post(`${API}/refunds`).set(bearer(accountant.token)).send({ paymentId: ids.pay4, amountMinor: 100, reason: 'Cancelled payment' }).expect(409);
    await request(srv).post(`${API}/refunds`).set(bearer(accountant.token)).send({ paymentId: ids.pay6, amountMinor: 100, reason: 'Failed payment' }).expect(409);
    expect((await request(srv).get(`${API}/refunds?paymentId=${ids.pay1}`).set(bearer(accountant.token)).expect(200)).body.total).toBe(0);

    // accountant requests a partial cash refund of 40,000 on the 100,000 cash payment
    const r1 = await request(srv).post(`${API}/refunds`).set(bearer(accountant.token)).send({ paymentId: ids.pay1, amountMinor: 40000, reason: 'Wrong item served' }).expect(201);
    ids.refund1 = r1.body.id;
    expect(r1.body).toMatchObject({ status: 'PENDING', amountMinor: 40000, currency: 'ETB', reason: 'Wrong item served', providerRefundId: null, processedAt: null, shiftId: null, approvedById: null, paymentId: ids.pay1, orderId: ids.order1, branchId: owner.branchId });
    expect(r1.body.requestedBy).toMatchObject({ id: accountant.id });
    expect(r1.body.payment).toMatchObject({ id: ids.pay1, reference: ids.pay1Ref, methodKind: 'CASH', status: 'COMPLETED', amountMinor: 100000, refundedMinor: 0 });

    // the request alone moves no money
    let pay1 = await request(srv).get(`${API}/payments/${ids.pay1}`).set(bearer(accountant.token)).expect(200);
    expect(pay1.body).toMatchObject({ status: 'COMPLETED', refundedMinor: 0 });
    expect((await request(srv).get(`${API}/finance/ledger?type=REFUND`).set(bearer(accountant.token)).expect(200)).body.total).toBe(0);

    // maker-checker: the requester can never approve, cashiers have no finance:refund
    const selfApprove = await request(srv).post(`${API}/refunds/${ids.refund1}/approve`).set(bearer(accountant.token)).expect(403);
    expect(selfApprove.body.message).toMatch(/different user/i);
    await request(srv).post(`${API}/refunds/${ids.refund1}/approve`).set(bearer(cashier.token)).expect(403);
    await request(srv).post(`${API}/refunds/${ids.refund1}/reject`).set(bearer(cashier.token)).send({}).expect(403);
    await request(srv).post(`${API}/refunds/${ids.refund1}/process`).set(bearer(cashier.token)).send({}).expect(403);
    // cannot process before approval
    const early = await request(srv).post(`${API}/refunds/${ids.refund1}/process`).set(bearer(owner.accessToken)).send({}).expect(409);
    expect(early.body.message).toMatch(/only approved refunds/i);

    // owner approves
    const approved = await request(srv).post(`${API}/refunds/${ids.refund1}/approve`).set(bearer(owner.accessToken)).expect(201);
    expect(approved.body).toMatchObject({ status: 'APPROVED', approvedById: owner.userId });
    expect(approved.body.approvedBy).toMatchObject({ id: owner.userId });
    await request(srv).post(`${API}/refunds/${ids.refund1}/approve`).set(bearer(owner.accessToken)).expect(409);
    // approval still moves no money
    expect((await request(srv).get(`${API}/payments/${ids.pay1}`).set(bearer(accountant.token)).expect(200)).body.refundedMinor).toBe(0);

    // cash refunds are paid out from the processor's own open shift
    const noShift = await request(srv).post(`${API}/refunds/${ids.refund1}/process`).set(bearer(accountant.token)).send({}).expect(409);
    expect(noShift.body.message).toMatch(/open a cashier shift before paying out cash refunds/i);
    const processed = await request(srv).post(`${API}/refunds/${ids.refund1}/process`).set(bearer(owner.accessToken)).send({}).expect(201);
    expect(processed.body).toMatchObject({ status: 'PROCESSED', shiftId: ids.shiftOwner, amountMinor: 40000, providerRefundId: null, approvedById: owner.userId });
    expect(processed.body.processedAt).toBeTruthy();
    expect(processed.body.shift).toMatchObject({ id: ids.shiftOwner, status: 'OPEN' });
    // processing twice is refused
    await request(srv).post(`${API}/refunds/${ids.refund1}/process`).set(bearer(owner.accessToken)).send({}).expect(409);

    // payment, order and ledger reflect the refund without rewriting history
    pay1 = await request(srv).get(`${API}/payments/${ids.pay1}`).set(bearer(owner.accessToken)).expect(200);
    expect(pay1.body).toMatchObject({ status: 'PARTIALLY_REFUNDED', refundedMinor: 40000, amountMinor: 100000 });
    expect(pay1.body.order).toMatchObject({ paidMinor: nums.T1, refundedMinor: 40000 });
    expect(pay1.body.receipts.some((r: any) => r.type === 'REFUND' && r.totalMinor === 40000)).toBe(true);
    expect(pay1.body.refunds).toHaveLength(1);
    expect(pay1.body.refunds[0]).toMatchObject({ id: ids.refund1, status: 'PROCESSED', amountMinor: 40000 });

    const refundReceipts = await request(srv).get(`${API}/receipts?paymentId=${ids.pay1}&type=REFUND`).set(bearer(accountant.token)).expect(200);
    expect(refundReceipts.body.total).toBe(1);
    const rr = await request(srv).get(`${API}/receipts/${refundReceipts.body.rows[0].id}`).set(bearer(accountant.token)).expect(200);
    expect(rr.body).toMatchObject({ type: 'REFUND', totalMinor: 40000, subtotalMinor: 0, discountMinor: 0, serviceMinor: 0, taxMinor: 0, orderId: ids.order1, paymentId: ids.pay1, shiftId: ids.shiftOwner, currency: 'ETB' });
    expect(rr.body.snapshot).toMatchObject({ type: 'REFUND', refund: { id: ids.refund1, amountMinor: 40000, currency: 'ETB', reason: 'Wrong item served' }, payment: { reference: ids.pay1Ref, methodKind: 'CASH', amountMinor: 100000, refundedMinor: 40000, status: 'PARTIALLY_REFUNDED', providerRefundId: null }, order: { id: ids.order1, orderNumber: ids.order1Number } });
    expect(rr.body.snapshot.refund.processedBy).toMatch(/Owner/);

    // over-refunding is bounded by what remains (100,000 − 40,000 = 60,000)
    const tooMuch = await request(srv).post(`${API}/refunds`).set(bearer(accountant.token)).send({ paymentId: ids.pay1, amountMinor: 60001, reason: 'Too much again' }).expect(400);
    expect(tooMuch.body.message).toMatch(/60000/);

    // a pending request reserves its amount; a rejection releases it
    const r2 = await request(srv).post(`${API}/refunds`).set(bearer(accountant.token)).send({ paymentId: ids.pay1, amountMinor: 60000, reason: 'Full remainder refund' }).expect(201);
    const overReserved = await request(srv).post(`${API}/refunds`).set(bearer(accountant.token)).send({ paymentId: ids.pay1, amountMinor: 1, reason: 'One more santim' }).expect(400);
    expect(overReserved.body.message).toMatch(/refundable amount of 0/i);
    const rejected = await request(srv).post(`${API}/refunds/${r2.body.id}/reject`).set(bearer(owner.accessToken)).send({ reason: 'Outside refund window' }).expect(201);
    expect(rejected.body).toMatchObject({ status: 'REJECTED', approvedById: owner.userId });
    expect(rejected.body.approvedBy).toMatchObject({ id: owner.userId });
    await request(srv).post(`${API}/refunds/${r2.body.id}/approve`).set(bearer(accountant.token)).expect(409);
    await request(srv).post(`${API}/refunds/${r2.body.id}/process`).set(bearer(accountant.token)).send({}).expect(409);
    await request(srv).post(`${API}/refunds/${r2.body.id}/reject`).set(bearer(owner.accessToken)).send({}).expect(409);
    // the rejection released the reservation: a smaller refund can be requested and rejected again
    const r3 = await request(srv).post(`${API}/refunds`).set(bearer(accountant.token)).send({ paymentId: ids.pay1, amountMinor: 5000, reason: 'Goodwill adjustment' }).expect(201);
    const r3Rejected = await request(srv).post(`${API}/refunds/${r3.body.id}/reject`).set(bearer(owner.accessToken)).send({}).expect(201);
    expect(r3Rejected.body.status).toBe('REJECTED');
    expect(r3Rejected.body.reason).toBe('Goodwill adjustment'); // the request's own reason is untouched by the rejection
    // the payment is still partially refunded and can still be refunded up to 60,000
    pay1 = await request(srv).get(`${API}/payments/${ids.pay1}`).set(bearer(accountant.token)).expect(200);
    expect(pay1.body).toMatchObject({ status: 'PARTIALLY_REFUNDED', refundedMinor: 40000 });

    // non-cash refund: requested by the owner, approved & processed by the accountant with the bank reversal reference
    const r4 = await request(srv).post(`${API}/refunds`).set(bearer(owner.accessToken)).send({ paymentId: ids.pay3, amountMinor: nums.T2, reason: 'Bank transfer reversed by guest' }).expect(201);
    ids.refundBank = r4.body.id;
    expect(r4.body).toMatchObject({ status: 'PENDING', amountMinor: nums.T2 });
    const ownerApprove = await request(srv).post(`${API}/refunds/${ids.refundBank}/approve`).set(bearer(owner.accessToken)).expect(403);
    expect(ownerApprove.body.message).toMatch(/different user/i);
    const r4Approved = await request(srv).post(`${API}/refunds/${ids.refundBank}/approve`).set(bearer(accountant.token)).expect(201);
    expect(r4Approved.body).toMatchObject({ status: 'APPROVED', approvedById: accountant.id });
    const missingRef = await request(srv).post(`${API}/refunds/${ids.refundBank}/process`).set(bearer(accountant.token)).send({}).expect(400);
    expect(missingRef.body.message).toMatch(/providerRefundId/i);
    const r4Processed = await request(srv).post(`${API}/refunds/${ids.refundBank}/process`).set(bearer(accountant.token)).send({ providerRefundId: 'BT-REV-0001' }).expect(201);
    expect(r4Processed.body).toMatchObject({ status: 'PROCESSED', shiftId: null, providerRefundId: 'BT-REV-0001', amountMinor: nums.T2 });
    expect(r4Processed.body.shift).toBeNull();
    const pay3 = await request(srv).get(`${API}/payments/${ids.pay3}`).set(bearer(accountant.token)).expect(200);
    expect(pay3.body).toMatchObject({ status: 'REFUNDED', refundedMinor: nums.T2 });
    expect(pay3.body.order).toMatchObject({ refundedMinor: nums.T2, paidMinor: nums.T2 });
    expect(pay3.body.receipts.filter((r: any) => r.type === 'REFUND')).toHaveLength(1);
    // a fully refunded payment cannot be refunded again
    await request(srv).post(`${API}/refunds`).set(bearer(owner.accessToken)).send({ paymentId: ids.pay3, amountMinor: 100, reason: 'Double refund' }).expect(409);

    // list, filters and detail
    const list = await request(srv).get(`${API}/refunds?branchId=${owner.branchId}&pageSize=50`).set(bearer(accountant.token)).expect(200);
    expect(list.body.total).toBe(4);
    const processedList = await request(srv).get(`${API}/refunds?status=PROCESSED&pageSize=50`).set(bearer(accountant.token)).expect(200);
    expect(processedList.body.total).toBe(2);
    expect(processedList.body.rows.every((r: any) => r.status === 'PROCESSED')).toBe(true);
    expect(processedList.body.rows.map((r: any) => r.id).sort()).toEqual([ids.refund1, ids.refundBank].sort());
    const pendingList = await request(srv).get(`${API}/refunds?status=PENDING`).set(bearer(accountant.token)).expect(200);
    expect(pendingList.body.total).toBe(0);
    const detail = await request(srv).get(`${API}/refunds/${ids.refund1}`).set(bearer(cashier.token)).expect(200);
    expect(detail.body).toMatchObject({ id: ids.refund1, status: 'PROCESSED', shiftId: ids.shiftOwner, requestedById: accountant.id, approvedById: owner.userId });
    expect(detail.body.payment.reference).toBe(ids.pay1Ref);
    expect(detail.body.order.orderNumber).toBe(ids.order1Number);
    expect(detail.body.shift.id).toBe(ids.shiftOwner);
    await request(srv).get(`${API}/refunds/${ghost}`).set(bearer(accountant.token)).expect(404);
    await request(srv).get(`${API}/refunds`).set(bearer(waiter.token)).expect(403);

    // ledger: REFUND debits, the cash one booked to the paying shift and the bank one without a shift
    const refundLedger = await request(srv).get(`${API}/finance/ledger?type=REFUND`).set(bearer(accountant.token)).expect(200);
    expect(refundLedger.body.total).toBe(2);
    const cashEntry = refundLedger.body.rows.find((r: any) => r.referenceId === ids.refund1);
    const bankEntry = refundLedger.body.rows.find((r: any) => r.referenceId === ids.refundBank);
    expect(cashEntry).toMatchObject({ direction: 'DEBIT', amountMinor: 40000, shiftId: ids.shiftOwner, referenceType: 'refund', branchId: owner.branchId, currency: 'ETB', createdById: owner.userId });
    expect(cashEntry.description).toContain(ids.pay1Ref);
    expect(bankEntry).toMatchObject({ direction: 'DEBIT', amountMinor: nums.T2, shiftId: null, referenceType: 'refund', createdById: accountant.id });
    expect(bankEntry.description).toContain('Bank transfer');
  });

  // ── Expenses ────────────────────────────────────────────────────────────
  it('records expenses, requires a second approver, posts EXPENSE debits and reverses approved expenses with an ADJUSTMENT credit', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const ledgerOf = async (type: string) => (await request(srv).get(`${API}/finance/ledger?type=${type}&pageSize=100`).set(bearer(accountant.token)).expect(200)).body;

    // permissions & validation
    await request(srv).post(`${API}/expenses`).set(bearer(cashier.token)).send({ category: 'Utilities', description: 'Nope', amountMinor: 100, expenseDate: today }).expect(403);
    await request(srv).post(`${API}/expenses`).set(bearer(waiter.token)).send({ category: 'Utilities', description: 'Nope', amountMinor: 100, expenseDate: today }).expect(403);
    await request(srv).post(`${API}/expenses`).set(bearer(accountant.token)).send({ category: 'Utilities', description: 'Bad date', amountMinor: 100, expenseDate: '2026-02-30' }).expect(400);
    await request(srv).post(`${API}/expenses`).set(bearer(accountant.token)).send({ category: 'Utilities', description: 'Bad date', amountMinor: 100, expenseDate: '17/12/2026' }).expect(400);
    await request(srv).post(`${API}/expenses`).set(bearer(accountant.token)).send({ category: 'Utilities', description: 'Zero amount', amountMinor: 0, expenseDate: today }).expect(400);
    await request(srv).post(`${API}/expenses`).set(bearer(accountant.token)).send({ category: 'Utilities', description: 'x', amountMinor: 100, expenseDate: today }).expect(400);
    await request(srv).post(`${API}/expenses`).set(bearer(accountant.token)).send({ category: 'Utilities', description: 'Foreign branch', amountMinor: 100, expenseDate: today, branchId: other.branchId }).expect(404);

    // E1: branch expense recorded by accountant, approved by owner
    const e1 = await request(srv).post(`${API}/expenses`).set(bearer(accountant.token)).send({ branchId: owner.branchId, category: 'Utilities', description: 'Electricity bill', amountMinor: 25000, expenseDate: today, paidFrom: 'Cash' }).expect(201);
    ids.expense1 = e1.body.id;
    expect(e1.body).toMatchObject({ status: 'RECORDED', amountMinor: 25000, category: 'Utilities', description: 'Electricity bill', branchId: owner.branchId, paidFrom: 'Cash', approvedById: null, currency: 'ETB', createdById: accountant.id });
    expect(e1.body.branch).toMatchObject({ id: owner.branchId, name: owner.branchName });
    expect((await ledgerOf('EXPENSE')).total).toBe(0);

    // maker-checker
    const selfApprove = await request(srv).post(`${API}/expenses/${ids.expense1}/approve`).set(bearer(accountant.token)).expect(403);
    expect(selfApprove.body.message).toMatch(/different user/i);
    await request(srv).post(`${API}/expenses/${ids.expense1}/approve`).set(bearer(cashier.token)).expect(403);
    await request(srv).post(`${API}/expenses/${ids.expense1}/approve`).set(bearer(waiter.token)).expect(403);
    const e1Approved = await request(srv).post(`${API}/expenses/${ids.expense1}/approve`).set(bearer(owner.accessToken)).expect(201);
    expect(e1Approved.body).toMatchObject({ status: 'APPROVED', approvedById: owner.userId });
    await request(srv).post(`${API}/expenses/${ids.expense1}/approve`).set(bearer(owner.accessToken)).expect(409);

    let expenseLedger = await ledgerOf('EXPENSE');
    expect(expenseLedger.total).toBe(1);
    expect(expenseLedger.rows[0]).toMatchObject({ type: 'EXPENSE', direction: 'DEBIT', amountMinor: 25000, referenceType: 'expense', referenceId: ids.expense1, branchId: owner.branchId, currency: 'ETB', createdById: owner.userId });
    expect(expenseLedger.rows[0].description).toBe('Expense · Utilities: Electricity bill');

    // E2: tenant-level expense (no branch) recorded by owner, approved by accountant
    const e2 = await request(srv).post(`${API}/expenses`).set(bearer(owner.accessToken)).send({ category: 'Rent', description: 'Monthly premises rent', amountMinor: 100000, expenseDate: today }).expect(201);
    ids.expense2 = e2.body.id;
    expect(e2.body).toMatchObject({ status: 'RECORDED', branchId: null, amountMinor: 100000 });
    await request(srv).post(`${API}/expenses/${ids.expense2}/approve`).set(bearer(owner.accessToken)).expect(403);
    const e2Approved = await request(srv).post(`${API}/expenses/${ids.expense2}/approve`).set(bearer(accountant.token)).expect(201);
    expect(e2Approved.body).toMatchObject({ status: 'APPROVED', approvedById: accountant.id });
    expenseLedger = await ledgerOf('EXPENSE');
    expect(expenseLedger.total).toBe(2);
    expect(expenseLedger.rows.find((r: any) => r.referenceId === ids.expense2)).toMatchObject({ direction: 'DEBIT', amountMinor: 100000, branchId: null });

    // E3: approved then voided → the original debit stays, an ADJUSTMENT credit corrects it
    const e3 = await request(srv).post(`${API}/expenses`).set(bearer(accountant.token)).send({ branchId: owner.branchId, category: 'Supplies', description: 'Cleaning supplies', amountMinor: 12000, expenseDate: today }).expect(201);
    ids.expense3 = e3.body.id;
    await request(srv).post(`${API}/expenses/${ids.expense3}/approve`).set(bearer(owner.accessToken)).expect(201);
    await request(srv).post(`${API}/expenses/${ids.expense3}/void`).set(bearer(cashier.token)).send({}).expect(403);
    const e3Void = await request(srv).post(`${API}/expenses/${ids.expense3}/void`).set(bearer(owner.accessToken)).send({ reason: 'Duplicate receipt' }).expect(201);
    expect(e3Void.body.status).toBe('VOID');
    expect((await request(srv).post(`${API}/expenses/${ids.expense3}/void`).set(bearer(owner.accessToken)).send({})).status).toBe(409);
    await request(srv).post(`${API}/expenses/${ids.expense3}/approve`).set(bearer(owner.accessToken)).expect(409);
    const adjustments = await ledgerOf('ADJUSTMENT');
    expect(adjustments.total).toBe(1);
    expect(adjustments.rows[0]).toMatchObject({ type: 'ADJUSTMENT', direction: 'CREDIT', amountMinor: 12000, referenceType: 'expense', referenceId: ids.expense3, branchId: owner.branchId, createdById: owner.userId });
    expect(adjustments.rows[0].description).toBe('Void expense · Supplies: Cleaning supplies — Duplicate receipt');
    expenseLedger = await ledgerOf('EXPENSE');
    expect(expenseLedger.total).toBe(3);
    expect(expenseLedger.rows.filter((r: any) => r.referenceId === ids.expense3)).toHaveLength(1); // never updated or deleted

    // E4: voiding an expense that was never approved posts nothing to the ledger
    const e4 = await request(srv).post(`${API}/expenses`).set(bearer(accountant.token)).send({ category: 'Transport', description: 'Taxi (cancelled trip)', amountMinor: 3000, expenseDate: today }).expect(201);
    ids.expense4 = e4.body.id;
    const e4Void = await request(srv).post(`${API}/expenses/${ids.expense4}/void`).set(bearer(accountant.token)).send({}).expect(201);
    expect(e4Void.body.status).toBe('VOID');
    await request(srv).post(`${API}/expenses/${ids.expense4}/approve`).set(bearer(owner.accessToken)).expect(409);
    expect((await ledgerOf('ADJUSTMENT')).total).toBe(1);
    expect((await ledgerOf('EXPENSE')).total).toBe(3);

    // list, filters and detail
    const all = await request(srv).get(`${API}/expenses?pageSize=50`).set(bearer(cashier.token)).expect(200);
    expect(all.body.total).toBe(4);
    const approvedList = await request(srv).get(`${API}/expenses?status=APPROVED`).set(bearer(accountant.token)).expect(200);
    expect(approvedList.body.total).toBe(2);
    expect(approvedList.body.rows.map((r: any) => r.id).sort()).toEqual([ids.expense1, ids.expense2].sort());
    const byCategory = await request(srv).get(`${API}/expenses?category=util`).set(bearer(accountant.token)).expect(200);
    expect(byCategory.body.total).toBe(1);
    expect(byCategory.body.rows[0].id).toBe(ids.expense1);
    const byBranch = await request(srv).get(`${API}/expenses?branchId=${owner.branchId}`).set(bearer(accountant.token)).expect(200);
    expect(byBranch.body.total).toBe(2); // E1 approved + E3 voided at the branch (E2/E4 have no branch)
    const byRange = await request(srv).get(`${API}/expenses?from=${today}&to=${today}`).set(bearer(accountant.token)).expect(200);
    expect(byRange.body.total).toBe(4);
    const outOfRange = await request(srv).get(`${API}/expenses?from=2020-01-01&to=2020-01-02`).set(bearer(accountant.token)).expect(200);
    expect(outOfRange.body.total).toBe(0);
    await request(srv).get(`${API}/expenses?from=2026-02-30`).set(bearer(accountant.token)).expect(400);
    const detail = await request(srv).get(`${API}/expenses/${ids.expense1}`).set(bearer(cashier.token)).expect(200);
    expect(detail.body).toMatchObject({ id: ids.expense1, status: 'APPROVED', amountMinor: 25000 });
    await request(srv).get(`${API}/expenses/${ghost}`).set(bearer(accountant.token)).expect(404);
    await request(srv).get(`${API}/expenses`).set(bearer(waiter.token)).expect(403);
  });

  // ── Shift close & reconciliation ────────────────────────────────────────
  it('closes shifts with per-method counts, stores immutable reconciliation variances and frees the register', async () => {
    // live summary of the cashier's shift before closing
    const live = await request(srv).get(`${API}/pos/shifts/${ids.shift1}`).set(bearer(cashier.token)).expect(200);
    expect(live.body).toMatchObject({ status: 'OPEN', openingFloatMinor: 50000, expectedCashMinor: 50000 + nums.T1, cashPaymentsMinor: nums.T1, cashRefundsMinor: 0, nonCashExpectedMinor: nums.T2 + nums.T4, paymentsCount: 4, refundsCount: 0 });
    expect(method(live.body, 'CASH')).toMatchObject({ openingFloatMinor: 50000, paymentsMinor: nums.T1, refundsMinor: 0, expectedMinor: 50000 + nums.T1, countedMinor: null, paymentsCount: 2, refundsCount: 0 });
    expect(method(live.body, 'BANK_TRANSFER')).toMatchObject({ paymentsMinor: nums.T2, refundsMinor: 0, expectedMinor: nums.T2, paymentsCount: 1 });
    expect(method(live.body, 'TELEBIRR')).toMatchObject({ paymentsMinor: nums.T4, expectedMinor: nums.T4, paymentsCount: 1 });
    expect(method(live.body, 'CBE_BIRR')).toMatchObject({ paymentsMinor: 0, expectedMinor: 0, countedMinor: null });
    expect(method(live.body, 'CARD')).toMatchObject({ paymentsMinor: 0, expectedMinor: 0, countedMinor: null });

    // permissions: accountants have no pos:use; a cashier cannot close someone else's shift
    await request(srv).post(`${API}/pos/shifts/${ids.shift1}/close`).set(bearer(accountant.token)).send({ countedCashMinor: 0 }).expect(403);
    const notMine = await request(srv).post(`${API}/pos/shifts/${ids.shiftOwner}/close`).set(bearer(cashier.token)).send({ countedCashMinor: 0 }).expect(403);
    expect(notMine.body.message).toMatch(/cashier who opened this shift/i);
    await request(srv).post(`${API}/pos/shifts/${ghost}/close`).set(bearer(owner.accessToken)).send({ countedCashMinor: 0 }).expect(404);

    // validation
    await request(srv).post(`${API}/pos/shifts/${ids.shift1}/close`).set(bearer(cashier.token)).send({ countedCashMinor: -1 }).expect(400);
    await request(srv).post(`${API}/pos/shifts/${ids.shift1}/close`).set(bearer(cashier.token)).send({}).expect(400);
    const cashInMethods = await request(srv).post(`${API}/pos/shifts/${ids.shift1}/close`).set(bearer(cashier.token)).send({ countedCashMinor: 0, methodCounts: [{ methodKind: 'CASH', countedMinor: 0 }] }).expect(400);
    expect(cashInMethods.body.message).toMatch(/countedCashMinor is used for cash/i);
    const duplicateCount = await request(srv).post(`${API}/pos/shifts/${ids.shift1}/close`).set(bearer(cashier.token)).send({ countedCashMinor: 0, methodCounts: [{ methodKind: 'BANK_TRANSFER', countedMinor: 0 }, { methodKind: 'BANK_TRANSFER', countedMinor: 0 }] }).expect(400);
    expect(duplicateCount.body.message).toMatch(/duplicate count/i);
    // non-cash methods with a non-zero expectation must be counted
    const missingCount = await request(srv).post(`${API}/pos/shifts/${ids.shift1}/close`).set(bearer(cashier.token)).send({ countedCashMinor: 50000 + nums.T1 }).expect(400);
    expect(missingCount.body.message).toMatch(/countedMinor is required for (Bank transfer|Telebirr)/i);
    // nothing was closed by the failed attempts
    expect((await request(srv).get(`${API}/pos/shifts/${ids.shift1}`).set(bearer(cashier.token)).expect(200)).body.status).toBe('OPEN');

    // close: cash over by 500, bank transfer exact, telebirr short by 1,000
    const countedCash = 50000 + nums.T1 + 500;
    const closed = await request(srv)
      .post(`${API}/pos/shifts/${ids.shift1}/close`)
      .set(bearer(cashier.token))
      .send({
        countedCashMinor: countedCash,
        methodCounts: [
          { methodKind: 'BANK_TRANSFER', countedMinor: nums.T2 },
          { methodKind: 'TELEBIRR', countedMinor: nums.T4 - 1000 },
        ],
        notes: 'Evening count with supervisor',
      })
      .expect(201);
    expect(closed.body).toMatchObject({
      id: ids.shift1,
      status: 'CLOSED',
      openingFloatMinor: 50000,
      expectedCashMinor: 50000 + nums.T1,
      countedCashMinor: countedCash,
      varianceMinor: 500,
      notes: 'Evening count with supervisor',
      paymentsCount: 4,
      nonCashExpectedMinor: nums.T2 + nums.T4,
    });
    expect(closed.body.closedAt).toBeTruthy();
    expect(method(closed.body, 'CASH')).toMatchObject({ expectedMinor: 50000 + nums.T1, countedMinor: countedCash, varianceMinor: 500 });
    expect(method(closed.body, 'BANK_TRANSFER')).toMatchObject({ expectedMinor: nums.T2, countedMinor: nums.T2, varianceMinor: 0 });
    expect(method(closed.body, 'TELEBIRR')).toMatchObject({ expectedMinor: nums.T4, countedMinor: nums.T4 - 1000, varianceMinor: -1000 });
    expect(method(closed.body, 'CBE_BIRR')).toMatchObject({ expectedMinor: 0, countedMinor: null, varianceMinor: null });
    expect(method(closed.body, 'CARD')).toMatchObject({ expectedMinor: 0, countedMinor: null, varianceMinor: null });
    expect(closed.body.reconciliationRecords).toHaveLength(3);
    expect(closed.body.reconciliationRecords.map((r: any) => r.methodKind).sort()).toEqual(['BANK_TRANSFER', 'CASH', 'TELEBIRR']);
    expect(closed.body.reconciliationRecords.find((r: any) => r.methodKind === 'TELEBIRR')).toMatchObject({ expectedMinor: nums.T4, countedMinor: nums.T4 - 1000, varianceMinor: -1000 });
    expect(closed.body.reconciliationRecords.every((r: any) => r.reconciledAt)).toBe(true);

    // a closed shift cannot be closed again — not even by the owner
    const reclose = await request(srv).post(`${API}/pos/shifts/${ids.shift1}/close`).set(bearer(owner.accessToken)).send({ countedCashMinor: 0 }).expect(409);
    expect(reclose.body.message).toMatch(/already closed/i);

    // closing freed the register and the cashier: a new shift can be opened on MAIN
    const reopened = await request(srv).post(`${API}/pos/shifts`).set(bearer(cashier.token)).send({ branchId: owner.branchId, registerId: ids.registerMain, openingFloatMinor: 30000 }).expect(201);
    ids.shift2 = reopened.body.id;
    expect(reopened.body).toMatchObject({ status: 'OPEN', openingFloatMinor: 30000, expectedCashMinor: 30000, registerCode: 'MAIN', cashierId: cashier.id });
    const cur = await getCurrentShift(cashier.token);
    expect(cur && cur.id).toBe(ids.shift2);
    // a shift with nothing non-cash expected closes with just the cash count
    const closed2 = await request(srv).post(`${API}/pos/shifts/${ids.shift2}/close`).set(bearer(cashier.token)).send({ countedCashMinor: 29000 }).expect(201);
    expect(closed2.body).toMatchObject({ status: 'CLOSED', openingFloatMinor: 30000, expectedCashMinor: 30000, countedCashMinor: 29000, varianceMinor: -1000, paymentsCount: 0, nonCashExpectedMinor: 0 });
    expect(closed2.body.reconciliationRecords).toHaveLength(1);
    expect(closed2.body.reconciliationRecords[0]).toMatchObject({ methodKind: 'CASH', expectedMinor: 30000, countedMinor: 29000, varianceMinor: -1000 });
    expect(await getCurrentShift(cashier.token)).toBeNull();

    // the owner's shift: float 100,000 − 40,000 cash refund = 60,000 expected, counted exactly
    const ownerShift = await request(srv).get(`${API}/pos/shifts/${ids.shiftOwner}`).set(bearer(owner.accessToken)).expect(200);
    expect(ownerShift.body).toMatchObject({ status: 'OPEN', openingFloatMinor: 100000, expectedCashMinor: 60000, cashPaymentsMinor: 0, cashRefundsMinor: 40000, refundsCount: 1 });
    expect(method(ownerShift.body, 'CASH')).toMatchObject({ openingFloatMinor: 100000, paymentsMinor: 0, refundsMinor: 40000, expectedMinor: 60000, refundsCount: 1 });
    const ownerClosed = await request(srv).post(`${API}/pos/shifts/${ids.shiftOwner}/close`).set(bearer(owner.accessToken)).send({ countedCashMinor: 60000 }).expect(201);
    expect(ownerClosed.body).toMatchObject({ status: 'CLOSED', openingFloatMinor: 100000, expectedCashMinor: 60000, countedCashMinor: 60000, varianceMinor: 0, refundsCount: 1 });
    expect(ownerClosed.body.reconciliationRecords).toHaveLength(1);

    // closed shifts are listed with their stored snapshot
    const closedList = await request(srv).get(`${API}/pos/shifts?status=CLOSED&branchId=${owner.branchId}&pageSize=20`).set(bearer(accountant.token)).expect(200);
    expect(closedList.body.total).toBe(3);
    const row1 = closedList.body.rows.find((r: any) => r.id === ids.shift1);
    expect(row1).toMatchObject({ status: 'CLOSED', expectedCashMinor: 50000 + nums.T1, countedCashMinor: countedCash, varianceMinor: 500, registerCode: 'MAIN', cashierName: 'Staff Member' });
    expect(row1.closedAt).toBeTruthy();
    expect(closedList.body.rows.find((r: any) => r.id === ids.shift2)).toMatchObject({ varianceMinor: -1000, countedCashMinor: 29000 });
    expect(closedList.body.rows.find((r: any) => r.id === ids.shiftOwner)).toMatchObject({ varianceMinor: 0, countedCashMinor: 60000, expectedCashMinor: 60000, cashierId: owner.userId });
    // the stored snapshot is immutable: re-reading the shift returns the same reconciliation
    const reread = await request(srv).get(`${API}/pos/shifts/${ids.shift1}`).set(bearer(accountant.token)).expect(200);
    expect(reread.body).toMatchObject({ status: 'CLOSED', expectedCashMinor: 50000 + nums.T1, countedCashMinor: countedCash, varianceMinor: 500, paymentsCount: 4 });
    expect((await request(srv).get(`${API}/pos/shifts?status=OPEN&branchId=${owner.branchId}`).set(bearer(accountant.token)).expect(200)).body.total).toBe(0);
  });

  // ── Ledger & reports ────────────────────────────────────────────────────
  it('posts SALE entries on completion and reports sales, collections, refunds, outstanding balances, expenses and profit without conflating them', async () => {
    // orders 1, 2 and 4 were settled in full by their payments, which already completed them and posted their SALE entries
    for (const id of [ids.order1, ids.order2, ids.order4]) {
      const o = await request(srv).get(`${API}/orders/${id}`).set(bearer(owner.accessToken)).expect(200);
      expect(o.body).toMatchObject({ status: 'COMPLETED' });
      expect(o.body.completedAt).toBeTruthy();
    }
    // the unpaid and discounted bills represent revenue only once completed
    for (const id of [ids.order5, ids.order6, ids.order6Split]) await completeOrder(id);

    const t1 = bill([{ unitPriceMinor: DORO, quantity: 2 }, { unitPriceMinor: TIBS, quantity: 1 }]);
    const t2 = bill([{ unitPriceMinor: DORO, quantity: 1 }, { unitPriceMinor: COFFEE, quantity: 1 }]);
    const t4 = bill([{ unitPriceMinor: TIBS, quantity: 1 }]);
    const t5 = bill([{ unitPriceMinor: DORO, quantity: 1 }, { unitPriceMinor: TIBS, quantity: 1 }], 5000);
    const t6o = bill([{ unitPriceMinor: DORO, quantity: 1 }, { unitPriceMinor: TIBS, quantity: 1 }]);
    const t6s = bill([{ unitPriceMinor: DORO, quantity: 1 }, { unitPriceMinor: COFFEE, quantity: 1 }]);
    expect(nums.T1).toBe(t1.totalMinor);
    expect(nums.T2).toBe(t2.totalMinor);
    expect(nums.T4).toBe(t4.totalMinor);
    expect(nums.T5).toBe(t5.totalMinor);
    expect(nums.T6orig).toBe(t6o.totalMinor);
    expect(nums.T6split).toBe(t6s.totalMinor);

    // ── Append-only ledger ──
    const ledger = await request(srv).get(`${API}/finance/ledger?pageSize=100`).set(bearer(accountant.token)).expect(200);
    const byType = (t: string) => (ledger.body.rows as any[]).filter((r) => r.type === t);
    expect(ledger.body.total).toBe(16);
    expect(byType('SALE')).toHaveLength(6);
    expect(byType('PAYMENT')).toHaveLength(4);
    expect(byType('REFUND')).toHaveLength(2);
    expect(byType('EXPENSE')).toHaveLength(3);
    expect(byType('ADJUSTMENT')).toHaveLength(1);
    // every entry carries an amount, direction, currency, reference and timestamp
    for (const row of ledger.body.rows as any[]) {
      expect(row.amountMinor).toBeGreaterThan(0);
      expect(Number.isInteger(row.amountMinor)).toBe(true);
      expect(['CREDIT', 'DEBIT']).toContain(row.direction);
      expect(row.currency).toBe('ETB');
      expect(row.referenceType).toBeTruthy();
      expect(row.referenceId).toBeTruthy();
      expect(row.description).toBeTruthy();
      expect(row.occurredAt).toBeTruthy();
      expect([owner.branchId, null]).toContain(row.branchId);
    }
    const salesByOrder = (id: string) => byType('SALE').find((r: any) => r.referenceId === id);
    // settled bills post their SALE when the final payment completes the order (actor = whoever confirmed it)
    expect(salesByOrder(ids.order1)).toMatchObject({ direction: 'CREDIT', amountMinor: nums.T1, referenceType: 'order', branchId: owner.branchId, currency: 'ETB', createdById: cashier.id });
    expect(salesByOrder(ids.order1).description).toContain(ids.order1Number);
    expect(salesByOrder(ids.order2)).toMatchObject({ amountMinor: nums.T2, createdById: accountant.id });
    expect(salesByOrder(ids.order4)).toMatchObject({ amountMinor: nums.T4, createdById: null }); // completed by a signed provider webhook
    // unpaid bills post their SALE when the restaurant flow completes the order
    expect(salesByOrder(ids.order5)).toMatchObject({ amountMinor: nums.T5, createdById: owner.userId }); // sale booked net of the discount
    expect(salesByOrder(ids.order6)).toMatchObject({ amountMinor: nums.T6orig, createdById: owner.userId });
    expect(salesByOrder(ids.order6Split)).toMatchObject({ amountMinor: nums.T6split, createdById: owner.userId });
    // ledger is append-only through the API: no mutation routes exist
    expect((await request(srv).post(`${API}/finance/ledger`).set(bearer(owner.accessToken)).send({ amountMinor: 1 })).status).toBe(404);
    expect((await request(srv).delete(`${API}/finance/ledger/${byType('SALE')[0].id}`).set(bearer(owner.accessToken))).status).toBe(404);
    expect((await request(srv).patch(`${API}/finance/ledger/${byType('SALE')[0].id}`).set(bearer(owner.accessToken)).send({ amountMinor: 1 })).status).toBe(404);
    // ledger filters
    expect((await request(srv).get(`${API}/finance/ledger?type=SALE&branchId=${owner.branchId}`).set(bearer(accountant.token)).expect(200)).body.total).toBe(6);
    expect((await request(srv).get(`${API}/finance/ledger?type=SALE&from=2020-01-01&to=2020-01-02`).set(bearer(accountant.token)).expect(200)).body.total).toBe(0);

    // ── Reports ──
    const today = new Date().toISOString().slice(0, 10);
    const gross = 140000 + 57000 + 50000 + 95000 + 95000 + 57000; // 494,000 (pre-discount subtotals of completed orders)
    const discounts = 5000;
    const taxes = t1.taxMinor + t2.taxMinor + t4.taxMinor + t5.taxMinor + t6o.taxMinor + t6s.taxMinor;
    const totalBilled = t1.totalMinor + t2.totalMinor + t4.totalMinor + t5.totalMinor + t6o.totalMinor + t6s.totalMinor;
    const refunds = 40000 + nums.T2;
    const netSales = gross - discounts + 0 - refunds; // service charge is 0 for this tenant
    const payments = nums.T1 + nums.T2 + nums.T4;
    const branchExpenses = 25000; // E1 only (branch-assigned); E3 voided, E4 never approved
    const tenantExpenses = 125000; // E1 + E2 (E2 is tenant-level, no branch)
    const branchNetProfit = netSales - branchExpenses;
    const tenantNetProfit = netSales - tenantExpenses;
    const branchMarginBps = Math.round((branchNetProfit * 10000) / netSales);
    const tenantMarginBps = Math.round((tenantNetProfit * 10000) / netSales);
    const outstanding = nums.T5 + nums.T6orig + nums.T6split;
    expect(gross).toBe(494000);

    const report = await request(srv).get(`${API}/finance/reports?from=${today}&to=${today}&branchId=${owner.branchId}`).set(bearer(accountant.token)).expect(200);
    const r = report.body;
    expect(r.range).toEqual({ from: today, to: today, days: 1, branchId: owner.branchId, branchName: owner.branchName });
    expect(r.tenantName).toBeTruthy();
    expect(r.currency).toBe('ETB');

    expect(r.sales).toEqual({
      ordersCompleted: 6,
      grossSalesMinor: gross,
      discountsMinor: discounts,
      serviceChargesMinor: 0,
      taxesMinor: taxes,
      totalBilledMinor: totalBilled,
      refundsMinor: refunds,
      netSalesMinor: netSales,
    });
    // the accounting identities hold
    expect(r.sales.totalBilledMinor).toBe(r.sales.grossSalesMinor - r.sales.discountsMinor + r.sales.serviceChargesMinor + r.sales.taxesMinor);
    expect(r.sales.netSalesMinor).toBe(r.sales.grossSalesMinor - r.sales.discountsMinor + r.sales.serviceChargesMinor - r.sales.refundsMinor);

    expect(r.collections).toEqual({
      paymentsMinor: payments,
      refundsPaidMinor: refunds,
      netCollectedMinor: payments - refunds,
      byMethod: [
        { methodKind: 'CASH', label: 'Cash', paymentsMinor: nums.T1, paymentsCount: 2, refundsMinor: 40000, refundsCount: 1, netMinor: nums.T1 - 40000 },
        { methodKind: 'TELEBIRR', label: 'Telebirr', paymentsMinor: nums.T4, paymentsCount: 1, refundsMinor: 0, refundsCount: 0, netMinor: nums.T4 },
        { methodKind: 'BANK_TRANSFER', label: 'Bank transfer', paymentsMinor: nums.T2, paymentsCount: 1, refundsMinor: nums.T2, refundsCount: 1, netMinor: 0 },
      ],
    });

    // revenue, cash collected, outstanding and profit are distinct figures
    expect(r.outstanding).toEqual({ outstandingMinor: outstanding, billsCount: 3 });
    // a branch-filtered report only includes expenses assigned to that branch
    expect(r.expenses).toEqual({
      expensesMinor: branchExpenses,
      unallocatedMinor: 0,
      byCategory: [{ category: 'Utilities', amountMinor: 25000 }],
    });
    expect(r.profit).toEqual({ netSalesMinor: netSales, expensesMinor: branchExpenses, netProfitMinor: branchNetProfit, marginBps: branchMarginBps });
    expect(r.profit.netProfitMinor).toBeLessThan(r.sales.grossSalesMinor);
    expect(r.profit.netProfitMinor).not.toBe(r.collections.netCollectedMinor);
    expect(r.sales.netSalesMinor).not.toBe(r.collections.paymentsMinor);

    expect(r.reconciliation).toEqual({ closedShifts: 3, overShortMinor: -500, shortShifts: 1, overShifts: 1 });

    expect(r.byBranch).toHaveLength(1);
    expect(r.byBranch[0]).toEqual({
      branchId: owner.branchId,
      branchName: owner.branchName,
      ordersCompleted: 6,
      grossSalesMinor: gross,
      discountsMinor: discounts,
      serviceChargesMinor: 0,
      taxesMinor: taxes,
      totalBilledMinor: totalBilled,
      refundsMinor: refunds,
      paymentsMinor: payments,
      expensesMinor: branchExpenses,
      netSalesMinor: netSales,
      netCollectedMinor: payments - refunds,
      netProfitMinor: branchNetProfit,
    });
    expect(r.byBranch[0].netProfitMinor).toBe(r.profit.netProfitMinor);

    expect(r.daily).toHaveLength(1);
    expect(r.daily[0]).toEqual({
      date: today,
      ordersCompleted: 6,
      grossSalesMinor: gross,
      discountsMinor: discounts,
      serviceChargesMinor: 0,
      taxesMinor: taxes,
      totalBilledMinor: totalBilled,
      refundsMinor: refunds,
      paymentsMinor: payments,
      expensesMinor: branchExpenses,
      netSalesMinor: netSales,
      netCollectedMinor: payments - refunds,
      netProfitMinor: branchNetProfit,
    });

    // definitions are shipped with the report so the UI never has to invent them
    expect(typeof r.definitions.grossSalesMinor).toBe('string');
    expect(r.definitions.netProfitMinor).toMatch(/netSales/i);
    expect(r.definitions.netSalesMinor).toMatch(/tax excluded/i);

    // tenant-wide report: same sales/collections/outstanding, but unallocated expenses now count
    const tenantWide = await request(srv).get(`${API}/finance/reports?from=${today}&to=${today}`).set(bearer(cashier.token)).expect(200);
    expect(tenantWide.body.sales).toEqual(r.sales);
    expect(tenantWide.body.collections).toEqual(r.collections);
    expect(tenantWide.body.outstanding).toEqual(r.outstanding);
    expect(tenantWide.body.reconciliation).toEqual(r.reconciliation);
    expect(tenantWide.body.range).toMatchObject({ from: today, to: today, branchId: null, branchName: null, days: 1 });
    expect(tenantWide.body.expenses).toEqual({
      expensesMinor: tenantExpenses,
      unallocatedMinor: 100000,
      byCategory: [
        { category: 'Rent', amountMinor: 100000 },
        { category: 'Utilities', amountMinor: 25000 },
      ],
    });
    expect(tenantWide.body.profit).toEqual({ netSalesMinor: netSales, expensesMinor: tenantExpenses, netProfitMinor: tenantNetProfit, marginBps: tenantMarginBps });
    expect(tenantWide.body.profit.netProfitMinor).toBe(r.profit.netProfitMinor - 100000);
    expect(tenantWide.body.byBranch).toEqual(r.byBranch); // branch performance never absorbs tenant-level expenses
    expect(tenantWide.body.daily).toHaveLength(1);
    expect(tenantWide.body.daily[0]).toMatchObject({ date: today, expensesMinor: tenantExpenses, netProfitMinor: tenantNetProfit });

    // an empty historical range reports zeros, not today's figures
    const empty = await request(srv).get(`${API}/finance/reports?from=2020-01-01&to=2020-01-02`).set(bearer(accountant.token)).expect(200);
    expect(empty.body.range).toMatchObject({ from: '2020-01-01', to: '2020-01-02', days: 2 });
    expect(empty.body.sales).toEqual({ ordersCompleted: 0, grossSalesMinor: 0, discountsMinor: 0, serviceChargesMinor: 0, taxesMinor: 0, totalBilledMinor: 0, refundsMinor: 0, netSalesMinor: 0 });
    expect(empty.body.collections).toEqual({ paymentsMinor: 0, refundsPaidMinor: 0, netCollectedMinor: 0, byMethod: [] });
    expect(empty.body.expenses).toEqual({ expensesMinor: 0, unallocatedMinor: 0, byCategory: [] });
    expect(empty.body.profit).toEqual({ netSalesMinor: 0, expensesMinor: 0, netProfitMinor: 0, marginBps: null });
    expect(empty.body.outstanding).toEqual({ outstandingMinor: 0, billsCount: 0 });
    expect(empty.body.reconciliation).toEqual({ closedShifts: 0, overShortMinor: 0, shortShifts: 0, overShifts: 0 });
    expect(empty.body.daily).toEqual([]);

    // range validation
    await request(srv).get(`${API}/finance/reports?from=2026-02-30`).set(bearer(accountant.token)).expect(400);
    await request(srv).get(`${API}/finance/reports?from=${today}&to=2020-01-01`).set(bearer(accountant.token)).expect(400);
    const tooLong = await request(srv).get(`${API}/finance/reports?from=2024-01-01&to=${today}`).set(bearer(accountant.token)).expect(400);
    expect(tooLong.body.message).toMatch(/366/);
    await request(srv).get(`${API}/finance/reports?branchId=${ghost}`).set(bearer(accountant.token)).expect(404);
    // default range = today
    const defaulted = await request(srv).get(`${API}/finance/reports`).set(bearer(owner.accessToken)).expect(200);
    expect(defaulted.body.range).toMatchObject({ from: today, to: today, days: 1 });
    // who can read reports: reports:read holders (cashier yes via reports:read, waiter/kitchen no)
    await request(srv).get(`${API}/finance/reports`).set(bearer(waiter.token)).expect(403);
    await request(srv).get(`${API}/finance/reports`).set(bearer(kitchen.token)).expect(403);
    await request(srv).get(`${API}/finance/ledger`).set(bearer(waiter.token)).expect(403);
    expect((await request(srv).get(`${API}/finance/ledger`).set(bearer(cashier.token)).expect(200)).body.total).toBe(16);
  });

  // ── Realtime ────────────────────────────────────────────────────────────
  it('broadcasts payment.completed to the tenant’s authenticated sockets and never to another tenant', async () => {
    if (!srv.listening) await app.listen(0);
    const address = srv.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    expect(port).toBeGreaterThan(0);

    const shift3 = await request(srv).post(`${API}/pos/shifts`).set(bearer(cashier.token)).send({ branchId: owner.branchId, registerId: ids.registerMain, openingFloatMinor: 0 }).expect(201);
    ids.shift3 = shift3.body.id;
    const o7 = await placeOrder([{ menuItemId: ids.coffee, quantity: 1 }]);
    ids.order7 = o7.id;
    nums.T7 = o7.totalMinor;

    const client = await connectSocket(cashier.token, port);
    const otherClient = await connectSocket(other.accessToken, port);
    let leaked = false;
    otherClient.onAny(() => {
      leaked = true;
    });
    const completedEvent = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('payment.completed timeout')), 5000);
      client.once('payment.completed', (payload) => {
        clearTimeout(timer);
        resolve(payload as Record<string, unknown>);
      });
    });

    const paid = await pay(cashier.token, { orderId: ids.order7, methodKind: 'CASH', amountMinor: o7.totalMinor, amountTenderedMinor: o7.totalMinor }).expect(201);
    expect(paid.body).toMatchObject({ status: 'COMPLETED', amountMinor: o7.totalMinor, changeMinor: 0, shiftId: ids.shift3 });

    const payload = await completedEvent;
    expect(payload).toMatchObject({
      id: paid.body.id,
      reference: paid.body.reference,
      orderId: ids.order7,
      branchId: owner.branchId,
      methodKind: 'CASH',
      amountMinor: o7.totalMinor,
      currency: 'ETB',
      status: 'COMPLETED',
      refundedMinor: 0,
    });
    expect(typeof payload.verifiedAt).toBe('string');
    expect(typeof payload.updatedAt).toBe('string');

    await new Promise((r) => setTimeout(r, 250));
    client.disconnect();
    otherClient.disconnect();
    expect(leaked).toBe(false);
  });

  // ── Tenant isolation ────────────────────────────────────────────────────
  it('isolates POS, payments, finance and webhook data between tenants', async () => {
    const h = bearer(other.accessToken);
    // lists are empty for the other tenant
    expect((await request(srv).get(`${API}/pos/registers`).set(h).expect(200)).body).toEqual([]);
    expect((await request(srv).get(`${API}/pos/shifts`).set(h).expect(200)).body.total).toBe(0);
    expect((await request(srv).get(`${API}/pos/bills?status=all`).set(h).expect(200)).body.total).toBe(0);
    expect((await request(srv).get(`${API}/pos/bills?status=settled`).set(h).expect(200)).body.total).toBe(0);
    expect((await request(srv).get(`${API}/payments`).set(h).expect(200)).body.total).toBe(0);
    expect((await request(srv).get(`${API}/receipts`).set(h).expect(200)).body.total).toBe(0);
    expect((await request(srv).get(`${API}/refunds`).set(h).expect(200)).body.total).toBe(0);
    expect((await request(srv).get(`${API}/expenses`).set(h).expect(200)).body.total).toBe(0);
    expect((await request(srv).get(`${API}/finance/ledger`).set(h).expect(200)).body.total).toBe(0);

    // providers are per tenant: external methods are unavailable and carry no webhook URL
    const providers = await request(srv).get(`${API}/payments/providers`).set(h).expect(200);
    const tele = providers.body.find((p: any) => p.code === 'TELEBIRR');
    expect(tele).toMatchObject({ available: false, webhookPath: null, hasCredentials: false, hasWebhookSecret: false, isEnabled: false, isConfigured: false });
    expect(providers.body.find((p: any) => p.code === 'CASH')).toMatchObject({ available: true });

    // reports are zeroed
    const rep = await request(srv).get(`${API}/finance/reports`).set(h).expect(200);
    expect(rep.body.sales.grossSalesMinor).toBe(0);
    expect(rep.body.sales.ordersCompleted).toBe(0);
    expect(rep.body.collections.paymentsMinor).toBe(0);
    expect(rep.body.outstanding.outstandingMinor).toBe(0);
    expect(rep.body.expenses.expensesMinor).toBe(0);
    expect(rep.body.profit).toEqual({ netSalesMinor: 0, expensesMinor: 0, netProfitMinor: 0, marginBps: null });

    // direct access by id is a 404 everywhere
    await request(srv).get(`${API}/pos/bills/${ids.order1}`).set(h).expect(404);
    await request(srv).post(`${API}/pos/bills/${ids.order5}/discount`).set(h).send({ amountMinor: 100, reason: 'Cross-tenant' }).expect(404);
    await request(srv).post(`${API}/pos/bills/${ids.order6}/split`).set(h).send({ items: [{ orderItemId: ghost, quantity: 1 }] }).expect(404);
    await request(srv).get(`${API}/pos/shifts/${ids.shift1}`).set(h).expect(404);
    await request(srv).post(`${API}/pos/shifts/${ids.shift3}/close`).set(h).send({ countedCashMinor: 0 }).expect(404);
    await request(srv).post(`${API}/pos/shifts`).set(h).send({ branchId: other.branchId, registerId: ids.registerMain, openingFloatMinor: 0 }).expect(404);
    await request(srv).get(`${API}/payments/${ids.pay5}`).set(h).expect(404);
    await pay(other.accessToken, { orderId: ids.order7, methodKind: 'CASH', amountMinor: 100, amountTenderedMinor: 100 }).expect(404);
    await request(srv).post(`${API}/payments/${ids.pay5}/verify`).set(h).send({ providerReference: 'HACK' }).expect(404);
    await request(srv).post(`${API}/payments/${ids.pay5}/cancel`).set(h).send({}).expect(404);
    await request(srv).get(`${API}/receipts/${ids.rcp1}`).set(h).expect(404);
    expect((await request(srv).get(`${API}/receipts?orderId=${ids.order1}`).set(h).expect(200)).body.total).toBe(0);
    await request(srv).get(`${API}/refunds/${ids.refund1}`).set(h).expect(404);
    await request(srv).post(`${API}/refunds`).set(h).send({ paymentId: ids.pay1, amountMinor: 100, reason: 'Cross tenant' }).expect(404);
    await request(srv).post(`${API}/refunds/${ids.refund1}/approve`).set(h).expect(404);
    await request(srv).post(`${API}/expenses/${ids.expense1}`).set(h).send({}).expect(404);
    await request(srv).get(`${API}/expenses/${ids.expense1}`).set(h).expect(404);
    await request(srv).post(`${API}/expenses/${ids.expense1}/approve`).set(h).expect(404);
    await request(srv).post(`${API}/expenses/${ids.expense1}/void`).set(h).send({}).expect(404);
    await request(srv).get(`${API}/finance/reports?branchId=${owner.branchId}`).set(h).expect(404);

    // the other tenant's own webhook endpoint cannot touch the first tenant's payments
    const otherSecret = 'whsec_other_tenant_secret_0123456789';
    const configured = await request(srv).put(`${API}/payments/providers/CARD`).set(h).send({ isEnabled: true, credentials: { merchantId: 'other-m' }, webhookSecret: otherSecret }).expect(200);
    expect(configured.body).toMatchObject({ code: 'CARD', available: true, isConfigured: true });
    const otherHookPath = configured.body.webhookPath as string;
    expect(otherHookPath).toMatch(/^\/api\/v1\/payments\/webhooks\/card\/[A-Za-z0-9_-]+$/);
    expect(otherHookPath).not.toBe(ids.webhookPath.replace('telebirr', 'card'));
    const crossBody = JSON.stringify({ eventId: 'other-tenant-evt-1', eventType: 'payment.completed', data: { reference: ids.pay1Ref, amountMinor: 100000 } });
    const crossRes = await request(srv)
      .post(otherHookPath)
      .set('Content-Type', 'application/json')
      .set('x-aurevia-signature', createHmac('sha256', otherSecret).update(crossBody).digest('hex'))
      .send(crossBody)
      .expect(200);
    expect(crossRes.body).toEqual({ received: true, ignored: true });
    const untouched = await request(srv).get(`${API}/payments/${ids.pay1}`).set(bearer(owner.accessToken)).expect(200);
    expect(untouched.body).toMatchObject({ status: 'PARTIALLY_REFUNDED', refundedMinor: 40000 });
    // the first tenant's signing secret is not valid on the other tenant's endpoint
    await request(srv)
      .post(otherHookPath)
      .set('Content-Type', 'application/json')
      .set('x-aurevia-signature', createHmac('sha256', 'whsec_telebirr_test_secret_0123456789').update(crossBody).digest('hex'))
      .send(crossBody)
      .expect(401);
  });

  // ── Permission matrix ───────────────────────────────────────────────────
  it('enforces the permission matrix for POS and finance endpoints', async () => {
    // waiters and kitchen staff have no POS/finance access at all
    for (const token of [waiter.token, kitchen.token]) {
      await request(srv).get(`${API}/pos/registers`).set(bearer(token)).expect(403);
      await request(srv).get(`${API}/pos/shifts`).set(bearer(token)).expect(403);
      await request(srv).get(`${API}/pos/shifts/current`).set(bearer(token)).expect(403);
      await request(srv).get(`${API}/pos/bills`).set(bearer(token)).expect(403);
      await request(srv).get(`${API}/payments`).set(bearer(token)).expect(403);
      await request(srv).get(`${API}/payments/providers`).set(bearer(token)).expect(403);
      await request(srv).get(`${API}/receipts`).set(bearer(token)).expect(403);
      await request(srv).get(`${API}/refunds`).set(bearer(token)).expect(403);
      await request(srv).get(`${API}/expenses`).set(bearer(token)).expect(403);
      await request(srv).get(`${API}/finance/ledger`).set(bearer(token)).expect(403);
      await request(srv).get(`${API}/finance/reports`).set(bearer(token)).expect(403);
      await pay(token, { orderId: ids.order7, methodKind: 'CASH', amountMinor: 100, amountTenderedMinor: 100 }).expect(403);
      await request(srv).post(`${API}/pos/shifts`).set(bearer(token)).send({ branchId: owner.branchId, registerId: ids.registerMain, openingFloatMinor: 0 }).expect(403);
    }
    // accountant: finance + payments + refunds, but no POS till operations
    await request(srv).get(`${API}/pos/bills`).set(bearer(accountant.token)).expect(403);
    await request(srv).get(`${API}/pos/registers`).set(bearer(accountant.token)).expect(200);
    await request(srv).get(`${API}/pos/shifts`).set(bearer(accountant.token)).expect(200);
    await request(srv).post(`${API}/pos/shifts`).set(bearer(accountant.token)).send({ branchId: owner.branchId, registerId: ids.registerMain, openingFloatMinor: 0 }).expect(403);
    await request(srv).post(`${API}/pos/bills/${ids.order6Split}/discount`).set(bearer(accountant.token)).send({ amountMinor: 100, reason: 'No permission' }).expect(403);
    // the accountant holds finance:* (finance:manage included) so register administration is allowed
    const accRegister = await request(srv).post(`${API}/pos/registers`).set(bearer(accountant.token)).send({ branchId: owner.branchId, name: 'Accountant Register', code: 'ACC' }).expect(201);
    expect(accRegister.body).toMatchObject({ code: 'ACC', openShift: null });
    // cashier: till operations, read-only finance, no approvals, no refunds, no provider config
    await request(srv).post(`${API}/payments/${ids.pay5}/verify`).set(bearer(cashier.token)).send({ providerReference: 'TB-X' }).expect(403);
    await request(srv).post(`${API}/refunds`).set(bearer(cashier.token)).send({ paymentId: ids.pay1, amountMinor: 100, reason: 'No permission' }).expect(403);
    await request(srv).post(`${API}/refunds/${ids.refund1}/approve`).set(bearer(cashier.token)).expect(403);
    await request(srv).post(`${API}/refunds/${ids.refund1}/reject`).set(bearer(cashier.token)).send({}).expect(403);
    await request(srv).post(`${API}/expenses`).set(bearer(cashier.token)).send({ category: 'Misc', description: 'No permission', amountMinor: 100, expenseDate: new Date().toISOString().slice(0, 10) }).expect(403);
    await request(srv).post(`${API}/expenses/${ids.expense1}/void`).set(bearer(cashier.token)).send({}).expect(403);
    await request(srv).put(`${API}/payments/providers/TELEBIRR`).set(bearer(cashier.token)).send({ isEnabled: false }).expect(403);
    await request(srv).post(`${API}/pos/registers`).set(bearer(cashier.token)).send({ branchId: owner.branchId, name: 'Cashier Register', code: 'CR' }).expect(403);
    await request(srv).patch(`${API}/pos/registers/${ids.registerMain}`).set(bearer(cashier.token)).send({ name: 'Renamed by cashier' }).expect(403);
    await request(srv).get(`${API}/pos/bills`).set(bearer(cashier.token)).expect(200);
    await request(srv).get(`${API}/receipts`).set(bearer(cashier.token)).expect(200);
    await request(srv).get(`${API}/payments/providers`).set(bearer(cashier.token)).expect(200);
    await request(srv).get(`${API}/refunds`).set(bearer(cashier.token)).expect(200);
    await request(srv).get(`${API}/expenses`).set(bearer(cashier.token)).expect(200);
    await request(srv).get(`${API}/finance/ledger`).set(bearer(cashier.token)).expect(200);
    await request(srv).get(`${API}/finance/reports`).set(bearer(cashier.token)).expect(200);
    // unauthenticated requests are rejected
    await request(srv).get(`${API}/pos/bills`).expect(401);
    await request(srv).get(`${API}/finance/reports`).expect(401);
    await request(srv).get(`${API}/finance/ledger`).expect(401);
    await request(srv).post(`${API}/payments`).send({ orderId: ids.order7, methodKind: 'CASH', amountMinor: 100, amountTenderedMinor: 100 }).expect(401);
    await request(srv).get(`${API}/payments/providers`).expect(401);
    // but the webhook endpoint is public by design (authenticated by HMAC, tested above)
    const unsigned = await hook(JSON.stringify({ eventId: 'evt-unauth-1', eventType: 'payment.completed', data: { reference: ids.pay1Ref } })).expect(401);
    expect(unsigned.body.message).toMatch(/invalid webhook signature/i);
  });
});
