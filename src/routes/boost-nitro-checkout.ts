import { Router } from 'express';
import { randomUUID } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';
import { supplierOrderPause } from './supplier-management';

export const nitroCheckoutRouter = Router();

const NITRO_API_URL = 'https://nitro.ng/api/v2';
const MARKUP_PERCENT = 20;
const orders = db.collection('boost_nitro_orders');
const revenue = db.collection('boost_nitro_revenue');
const serviceHealth = db.collection('boost_nitro_service_health');

type NitroService = {
  service: number | string;
  name?: string;
  type?: string;
  category?: string;
  rate?: string | number;
  min?: number | string;
  max?: number | string;
  description?: string;
  refill?: boolean;
  cancel?: boolean;
  country?: string | null;
  pick?: boolean;
  tier?: string;
  refill_window?: string;
  stock?: number | string;
  available_stock?: number | string;
  availableStock?: number | string;
  stock_count?: number | string;
  stockCount?: number | string;
  quantity_available?: number | string;
  quantityAvailable?: number | string;
};

const clean = (value: unknown, max = 200) => String(value ?? '').trim().slice(0, max);
const toKobo = (amount: number) => {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('INVALID_AMOUNT');
  const value = Math.round(amount * 100);
  if (!Number.isSafeInteger(value)) throw new Error('INVALID_AMOUNT');
  return value;
};
const fromKobo = (value: number) => Math.round(value) / 100;

function getSecret() {
  return process.env.FLUTTERWAVE_SECRET_KEY?.trim();
}

async function nitroRequest(params: Record<string, string>) {
  const key = process.env.NITRO_API_KEY?.trim();
  if (!key) throw new Error('NITRO_API_KEY_MISSING');
  const body = new URLSearchParams({ key, ...params });
  const response = await fetch(NITRO_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(20_000)
  });
  const raw = await response.text();
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    if (params.action === 'add') {
      console.error(JSON.stringify({
        level: 'error',
        event: 'NITRO_ORDER_RESPONSE_INVALID_JSON',
        upstreamStatus: response.status,
        responseLength: raw.length,
        serviceId: clean(params.service, 40),
        quantity: clean(params.quantity, 20)
      }));
    }
    throw new Error('NITRO_INVALID_RESPONSE');
  }
  if (!response.ok) {
    if (params.action === 'add') {
      console.error(JSON.stringify({
        level: 'error',
        event: 'NITRO_ORDER_HTTP_REJECTED',
        upstreamStatus: response.status,
        serviceId: clean(params.service, 40),
        quantity: clean(params.quantity, 20),
        providerError: clean(data?.error || data?.message, 240) || null
      }));
    }
    throw new Error('NITRO_HTTP_' + response.status);
  }
  if (params.action === 'add') {
    console.info(JSON.stringify({
      level: data?.order ? 'info' : 'warn',
      event: data?.order ? 'NITRO_ORDER_ACCEPTED' : 'NITRO_ORDER_RESPONSE',
      upstreamStatus: response.status,
      serviceId: clean(params.service, 40),
      quantity: clean(params.quantity, 20),
      providerOrderId: data?.order !== undefined && data?.order !== null ? clean(data.order, 80) : null,
      providerError: clean(data?.error || data?.message, 240) || null,
      responseFields: data && typeof data === 'object' && !Array.isArray(data) ? Object.keys(data).slice(0, 20) : []
    }));
  }
  return data;
}

async function getLiveServices(): Promise<NitroService[]> {
  const data = await nitroRequest({ action: 'services' });
  if (!Array.isArray(data)) throw new Error(clean(data?.error || data?.message, 180) || 'NITRO_CATALOGUE_FAILED');
  return data as NitroService[];
}

function classifyNitroAvailability(message: unknown): 'temporarily_unavailable' | 'discontinued' | 'rejected' {
  const value = clean(message, 300).toLowerCase();
  if (value.includes('service discontinued')) return 'discontinued';
  if (value.includes('service not available') || value.includes('temporarily unavailable')) return 'temporarily_unavailable';
  return 'rejected';
}

function normalizeNitroPlatform(category: unknown, serviceName: unknown): string {
  const raw = clean(category, 100);
  const name = clean(serviceName, 220);
  const aliases: Array<[string, string[]]> = [
    ['Instagram', ['instagram']], ['TikTok', ['tiktok', 'tik tok']],
    ['Facebook', ['facebook']], ['YouTube', ['youtube', 'you tube']],
    ['Telegram', ['telegram']], ['X', ['twitter']],
    ['Snapchat', ['snapchat']], ['LinkedIn', ['linkedin']],
    ['Reddit', ['reddit']], ['WhatsApp', ['whatsapp', 'whats app']],
    ['Google', ['google']], ['Discord', ['discord']],
    ['Microsoft', ['microsoft']], ['Apple', ['apple']],
    ['Pinterest', ['pinterest']], ['Audiomack', ['audiomack']]
  ];
  const match = (value: string): string | undefined => {
    if (new RegExp('(^|[^a-z0-9])x([^a-z0-9]|$)', 'i').test(value)) return 'X';
    return aliases.find(([, terms]) => terms.some(term => value.toLowerCase().includes(term)))?.[0];
  };
  return match(raw) || match(name) || raw || 'Other';
}

function parseNitroQuantityLimits(message: unknown): { min: number; max: number } | null {
  const match = clean(message, 300).match(/quantity\s+must\s+be\s+between\s+([\d,]+)\s+and\s+([\d,]+)/i);
  if (!match) return null;
  const min = Number(match[1].replace(/,/g, ''));
  const max = Number(match[2].replace(/,/g, ''));
  return Number.isSafeInteger(min) && min > 0 && Number.isSafeInteger(max) && max >= min
    ? { min, max } : null;
}
function isCustomCommentsType(type: unknown): boolean {
  return ['custom comments', 'custom_comments', 'customcomments'].includes(clean(type, 80).toLowerCase());
}

function mapService(item: NitroService, health?: any) {
  const rate = Number(item.rate);
  // Nitro's catalogue currently documents no stock field. Accept common
  // explicit stock-count field names if Nitro adds one, without guessing.
  const rawStock = [
    item.stock, item.available_stock, item.availableStock,
    item.stock_count, item.stockCount,
    item.quantity_available, item.quantityAvailable
  ].find(value => value !== undefined && value !== null && value !== '');
  const parsedStock = rawStock === undefined ? NaN : Number(rawStock);
  const liveStock = Number.isFinite(parsedStock) && parsedStock >= 0 ? parsedStock : null;
  const catalogueMin = Number(item.min);
  const catalogueMax = Number(item.max);
  // Confirmed Nitro limits from actual supplier rejection responses.
  const confirmedLimits: Record<string, { min: number; max: number }> = {
    '639': { min: 500, max: 2147483647 },
    '649': { min: 50, max: 50000 }
  };
  const knownLimits = confirmedLimits[String(item.service)];
  const min = Number.isSafeInteger(health?.supplierMin) && health.supplierMin > 0
    ? health.supplierMin : knownLimits?.min ?? catalogueMin;
  const max = Number.isSafeInteger(health?.supplierMax) && health.supplierMax >= min
    ? health.supplierMax : knownLimits?.max ?? catalogueMax;
  const valid = Number.isFinite(rate) && rate > 0 &&
    Number.isInteger(min) && min > 0 && Number.isInteger(max) && max >= min;
  const supplierRateKobo = valid ? Math.ceil(rate * 100) : 0;
  const customerRateKobo = valid ? Math.ceil(supplierRateKobo * (1 + MARKUP_PERCENT / 100)) : 0;
  return {
    supplierServiceId: clean(item.service, 40),
    name: clean(item.name, 220),
    platform: normalizeNitroPlatform(item.category, item.name),
    type: clean(item.type, 80),
    supplierRatePer1000Naira: valid ? rate : null,
    customerRatePer1000Naira: valid ? fromKobo(customerRateKobo) : null,
    min: valid ? min : null,
    max: valid ? max : null,
    description: clean(item.description, 2000),
    refill: item.refill === true,
    cancel: item.cancel === true,
    country: clean(item.country, 12) || null,
    featured: item.pick === true,
    tier: clean(item.tier, 60),
    refillWindow: clean(item.refill_window, 80),
    stock: liveStock,
    availabilityStatus: health?.status || 'unconfirmed',
    // Nitro's documented API has no stock/availability query action. A real availability
    // decision is only returned by the actual "add" order action at checkout.
    availabilityCheckMode: 'supplier_order_submission',
    availabilityLabel: health?.status === 'temporarily_unavailable' ? 'Nitro reported this service unavailable' : health?.status === 'discontinued' ? 'Discontinued by Nitro' : health?.status === 'accepted' ? 'Nitro accepted a previous order · rechecked on every new order' : 'Nitro checks availability when your order is submitted',
    availabilityCheckedAt: health?.checkedAt || null,
    requiresComments: isCustomCommentsType(item.type),
    supportedOrderType: clean(item.type, 80).toLowerCase() === 'default' || isCustomCommentsType(item.type),
    availableForCheckout: valid && (clean(item.type, 80).toLowerCase() === 'default' || isCustomCommentsType(item.type)) && !['temporarily_unavailable', 'discontinued'].includes(health?.status)
  };
}

function validateLink(value: unknown) {
  const raw = clean(value, 2000);
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('INVALID_NITRO_LINK'); }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) {
    throw new Error('INVALID_NITRO_LINK');
  }
  return url.toString();
}

async function refundNitroWalletOrder(orderId: string, order: any) {
  const orderRef = orders.doc(orderId);
  const walletRef = db.collection('wallets').doc(String(order.userId));
  const ledgerRef = db.collection('wallet_transactions').doc(orderId + '_nitro_wallet_refund');
  return db.runTransaction(async transaction => {
    const [current, wallet, existing] = await Promise.all([
      transaction.get(orderRef), transaction.get(walletRef), transaction.get(ledgerRef)
    ]);
    if (!current.exists) throw new Error('NITRO_ORDER_NOT_FOUND');
    if (existing.exists) return { ...current.data(), refundStatus: 'credited_to_wallet', supplierStatus: 'refunded_to_wallet', status: 'refunded' };
    const amountKobo = Number(current.data()?.customerAmountKobo);
    const balanceKobo = Number(wallet.data()?.balanceKobo ?? 0);
    if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0 || !Number.isSafeInteger(balanceKobo) || balanceKobo < 0) {
      throw new Error('INVALID_NITRO_WALLET_REFUND');
    }
    transaction.set(walletRef, {
      currency: 'NGN',
      balanceKobo: balanceKobo + amountKobo,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    transaction.create(ledgerRef, {
      userId: order.userId,
      type: 'refund',
      direction: 'credit',
      status: 'success',
      provider: 'clinzy_wallet',
      reference: orderId,
      description: 'CLINZY BOOST Nitro order refund',
      amountKobo,
      amountNaira: fromKobo(amountKobo),
      currency: 'NGN',
      createdAt: FieldValue.serverTimestamp()
    });
    transaction.update(orderRef, {
      refundStatus: 'credited_to_wallet',
      refundCreditedAt: FieldValue.serverTimestamp(),
      supplierStatus: 'refunded_to_wallet',
      status: 'refunded',
      updatedAt: FieldValue.serverTimestamp()
    });
    return { ...current.data(), refundStatus: 'credited_to_wallet', supplierStatus: 'refunded_to_wallet', status: 'refunded' };
  });
}

async function requestNitroCustomerRefund(orderId: string, order: any) {
  const orderRef = orders.doc(orderId);
  const claim = await db.runTransaction(async transaction => {
    const snap = await transaction.get(orderRef);
    if (!snap.exists) throw new Error('NITRO_ORDER_NOT_FOUND');
    const current = snap.data()!;
    if (current.refundId || current.refundStatus === 'initiating' ||
        current.refundStatus === 'initiated' || current.refundStatus === 'pending_review') {
      return { shouldRequest: false, current };
    }
    if (current.paymentStatus !== 'paid' || !current.paymentTransactionId) {
      throw new Error('NITRO_REFUND_PAYMENT_NOT_VERIFIED');
    }
    transaction.update(orderRef, {
      refundStatus: 'initiating',
      refundStartedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return { shouldRequest: true, current };
  });
  if (!claim.shouldRequest) return claim.current;

  const secret = process.env.FLUTTERWAVE_SECRET_KEY?.trim();
  if (!secret) {
    await orderRef.update({ refundStatus: 'pending_review', supplierStatus: 'refund_required', updatedAt: FieldValue.serverTimestamp() });
    return { ...order, refundStatus: 'pending_review', supplierStatus: 'refund_required' };
  }

  try {
    const response = await fetch(
      'https://api.flutterwave.com/v3/transactions/' + encodeURIComponent(String(order.paymentTransactionId)) + '/refund',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: Number(order.customerAmountNaira),
          comments: 'CLINZY BOOST Nitro supplier rejected the order ' + orderId
        }),
        signal: AbortSignal.timeout(20_000)
      }
    );
    const result: any = await response.json();
    if (response.ok && result.status === 'success' && result.data?.id) {
      await orderRef.update({
        refundStatus: 'initiated',
        refundId: String(result.data.id),
        refundReference: clean(result.data.flw_ref, 120),
        refundProviderStatus: clean(result.data.status, 60),
        refundResponse: result.data,
        supplierStatus: 'refund_initiated',
        status: 'refund_initiated',
        refundInitiatedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
      return { ...order, refundStatus: 'initiated', supplierStatus: 'refund_initiated', status: 'refund_initiated' };
    }
    await orderRef.update({
      refundStatus: 'pending_review',
      refundError: clean(result?.message || result?.data, 220) || 'Flutterwave did not confirm refund initiation.',
      supplierStatus: 'refund_required',
      updatedAt: FieldValue.serverTimestamp()
    });
    return { ...order, refundStatus: 'pending_review', supplierStatus: 'refund_required' };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'FLUTTERWAVE_REFUND_UNCERTAIN';
    await orderRef.update({
      refundStatus: 'pending_review',
      refundError: message.slice(0, 180),
      supplierStatus: 'refund_required',
      updatedAt: FieldValue.serverTimestamp()
    });
    return { ...order, refundStatus: 'pending_review', supplierStatus: 'refund_required' };
  }
}

async function submitPaidOrder(orderId: string) {
  const orderRef = orders.doc(orderId);
  const claimed = await db.runTransaction(async transaction => {
    const snap = await transaction.get(orderRef);
    if (!snap.exists) throw new Error('NITRO_ORDER_NOT_FOUND');
    const order = snap.data()!;
    if (order.supplierOrderId) return { submit: false, order };
    if (order.supplierStatus === 'submitting' || order.supplierStatus === 'pending_review' ||
        order.supplierStatus === 'submitted' || order.supplierStatus === 'refund_required') {
      return { submit: false, order };
    }
    if (order.paymentStatus !== 'paid') throw new Error('NITRO_PAYMENT_NOT_CONFIRMED');
    if (!['not_submitted', 'paused_supplier_balance'].includes(String(order.supplierStatus))) return { submit: false, order };
    transaction.update(orderRef, {
      supplierStatus: 'submitting',
      supplierSubmissionStartedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return { submit: true, order };
  });

  if (!claimed.submit) return claimed.order;

  // Check only after claiming an order that is genuinely eligible for first
  // submission/retry. Never overwrite a previously submitted order's status.
  if (await supplierOrderPause('nitro')) {
    await orderRef.update({
      supplierStatus: 'paused_supplier_balance',
      status: 'paid_awaiting_supplier',
      supplierPauseReason: 'Nitro supplier balance is not currently verified as safe.',
      updatedAt: FieldValue.serverTimestamp()
    });
    const paused = await orderRef.get();
    return { ...(paused.data() || {}), supplierStatus: 'paused_supplier_balance', status: 'paid_awaiting_supplier',
      message: 'Payment is verified. Nitro ordering is paused until the supplier balance is checked and safe. Do not pay again.' };
  }

  const order = claimed.order;
  let providerResult: any;
  try {
    providerResult = await nitroRequest({
      action: 'add',
      service: String(order.supplierServiceId),
      link: String(order.link),
      quantity: String(order.quantity),
      ...(order.comments ? { comments: String(order.comments) } : {})
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'NITRO_SUBMISSION_UNCERTAIN';
    console.error(JSON.stringify({
      level: 'error',
      event: 'NITRO_ORDER_SUBMISSION_UNCERTAIN',
      orderId,
      serviceId: clean(order.supplierServiceId, 40),
      quantity: clean(order.quantity, 20),
      error: message.slice(0, 180)
    }));
    await orderRef.update({
      supplierStatus: 'pending_review',
      supplierError: message.slice(0, 180),
      updatedAt: FieldValue.serverTimestamp()
    });
    return { ...order, supplierStatus: 'pending_review', message: 'Payment verified. Nitro submission needs a safety check; do not pay again.' };
  }

  const supplierOrderId = providerResult?.order;
  if (supplierOrderId !== undefined && supplierOrderId !== null && String(supplierOrderId).trim()) {
    await serviceHealth.doc(String(order.supplierServiceId)).set({
      serviceId: String(order.supplierServiceId),
      status: 'accepted',
      checkedAt: FieldValue.serverTimestamp(),
      lastAcceptedAt: FieldValue.serverTimestamp(),
      lastError: FieldValue.delete()
    }, { merge: true });
    const ledgerRef = revenue.doc(orderId);
    await db.runTransaction(async transaction => {
      const current = await transaction.get(orderRef);
      const existingLedger = await transaction.get(ledgerRef);
      if (current.data()?.supplierOrderId) return;
      transaction.update(orderRef, {
        supplierOrderId: String(supplierOrderId),
        supplierStatus: 'submitted',
        status: 'processing',
        supplierResponse: providerResult,
        supplierSubmittedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
      if (!existingLedger.exists) {
        transaction.create(ledgerRef, {
          orderId,
          userId: order.userId,
          currency: 'NGN',
          customerPaidKobo: order.customerAmountKobo,
          supplierCostKobo: order.supplierCostKobo,
          grossMarginKobo: order.grossMarginKobo,
          markupPercent: MARKUP_PERCENT,
          supplier: 'Nitro',
          createdAt: FieldValue.serverTimestamp()
        });
      }
    });
    return { ...order, supplierOrderId: String(supplierOrderId), supplierStatus: 'submitted', status: 'processing' };
  }

  const providerError = clean(providerResult?.error || providerResult?.message, 240);
  const isDefinitiveRejection = !!providerError;
  console.warn(JSON.stringify({
    level: isDefinitiveRejection ? 'warn' : 'error',
    event: isDefinitiveRejection ? 'NITRO_ORDER_REJECTED' : 'NITRO_ORDER_RESPONSE_MISSING_ID',
    orderId,
    serviceId: clean(order.supplierServiceId, 40),
    serviceName: clean(order.serviceName, 120),
    quantity: clean(order.quantity, 20),
    providerError: providerError || null,
    responseFields: providerResult && typeof providerResult === 'object' && !Array.isArray(providerResult)
      ? Object.keys(providerResult).slice(0, 20) : []
  }));
  if (isDefinitiveRejection) {
    const availability = classifyNitroAvailability(providerError);
    const supplierLimits = parseNitroQuantityLimits(providerError);
    await serviceHealth.doc(String(order.supplierServiceId)).set({
      serviceId: String(order.supplierServiceId),
      status: availability === 'rejected' ? 'rejected' : availability,
      ...(supplierLimits ? { supplierMin: supplierLimits.min, supplierMax: supplierLimits.max } : {}),
      checkedAt: FieldValue.serverTimestamp(),
      lastError: providerError.slice(0, 240)
    }, { merge: true });
    if (supplierLimits) {
      console.warn(JSON.stringify({
        level: 'warn',
        event: 'NITRO_SERVICE_LIMITS_LEARNED',
        serviceId: clean(order.supplierServiceId, 40),
        min: supplierLimits.min,
        max: supplierLimits.max
      }));
    }
  }
  const nextStatus = isDefinitiveRejection ? 'refund_required' : 'pending_review';
  await orderRef.update({
    supplierStatus: nextStatus,
    supplierError: providerError || 'Nitro response did not include an order ID.',
    supplierResponse: providerResult,
    status: isDefinitiveRejection ? 'supplier_rejected' : 'pending_review',
    updatedAt: FieldValue.serverTimestamp()
  });
  if (isDefinitiveRejection) {
    if (order.paymentProvider === 'clinzy_wallet') {
      const refund = await refundNitroWalletOrder(orderId, order);
      return { ...order, supplierStatus: refund.supplierStatus, status: refund.status, refundStatus: refund.refundStatus, message: 'Nitro rejected the service. Your money has been returned to your CLINZY wallet.' };
    }
    const refund = await requestNitroCustomerRefund(orderId, order);
    return { ...order, supplierStatus: refund.supplierStatus, status: refund.status || 'refund_required', refundStatus: refund.refundStatus };
  }
  return { ...order, supplierStatus: nextStatus, status: 'pending_review' };
}

/**
 * Refresh a small number of submitted orders using Nitro's documented
 * standard-panel "status" action. Never infer completion from an order ID.
 * A status check is throttled per order to avoid exhausting Nitro's API limit.
 */
async function refreshNitroOrderStatus(orderId: string, order: any) {
  if (!order?.supplierOrderId || !['submitted', 'processing'].includes(String(order.supplierStatus || '').toLowerCase())) return order;
  const lastChecked = order.supplierStatusCheckedAt?.toDate
    ? order.supplierStatusCheckedAt.toDate().getTime()
    : 0;
  if (lastChecked && Date.now() - lastChecked < 60_000) return order;

  const statusResult = await nitroRequest({
    action: 'status',
    order: String(order.supplierOrderId)
  });
  const rawStatus = clean(statusResult?.status, 60).toLowerCase();
  if (!rawStatus || statusResult?.error) {
    throw new Error(clean(statusResult?.error || statusResult?.message, 180) || 'NITRO_STATUS_NOT_RETURNED');
  }

  const patch: Record<string, any> = {
    supplierStatusCheckedAt: FieldValue.serverTimestamp(),
    supplierLastStatus: clean(statusResult.status, 60),
    supplierLastStatusResponseFields: Object.keys(statusResult || {}).slice(0, 20),
    updatedAt: FieldValue.serverTimestamp()
  };
  const progressFields: Array<[string, string]> = [
    ['start_count', 'supplierStartCount'],
    ['remains', 'supplierRemains'],
    ['charge', 'supplierCharge'],
    ['currency', 'supplierCurrency']
  ];
  for (const [source, target] of progressFields) {
    if (statusResult[source] !== undefined && statusResult[source] !== null) {
      patch[target] = typeof statusResult[source] === 'string' || typeof statusResult[source] === 'number'
        ? statusResult[source] : clean(statusResult[source], 40);
    }
  }

  if (['completed', 'complete', 'done'].includes(rawStatus)) {
    patch.supplierStatus = 'completed';
    patch.status = 'delivered';
    patch.deliveredAt = FieldValue.serverTimestamp();
  } else if (['partial', 'partially completed', 'partially_completed'].includes(rawStatus)) {
    patch.supplierStatus = 'partial';
    patch.status = 'partially_delivered';
  } else if (['canceled', 'cancelled'].includes(rawStatus)) {
    patch.supplierStatus = 'cancelled';
    patch.status = 'supplier_cancelled';
    // Do not credit the customer's wallet until Nitro's refund is independently confirmed.
  } else if (['pending', 'in progress', 'processing', 'queued'].includes(rawStatus)) {
    patch.supplierStatus = 'submitted';
    patch.status = 'processing';
  } else {
    // Unknown supplier statuses are stored for admin review, never marked delivered.
    patch.supplierStatus = 'status_review';
    patch.status = 'pending_review';
  }

  await orders.doc(orderId).update(patch);
  return { ...order, ...patch, supplierStatusCheckedAt: new Date() };
}

/** Admin-only read-only supplier inspection. Does not submit orders or debit wallets. */
nitroCheckoutRouter.get('/admin/catalog-diagnostics', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const raw = await getLiveServices();
    const services = raw.map((item: any) => {
      const mapped = mapService(item);
      const rate = Number(item?.rate);
      const stockKeys = ['stock', 'available_stock', 'availableStock', 'stock_count', 'stockCount', 'quantity_available', 'quantityAvailable'];
      const stockKey = stockKeys.find(key => item?.[key] !== undefined && item?.[key] !== null && item?.[key] !== '');
      return {
        id: mapped.supplierServiceId,
        name: mapped.name,
        category: mapped.platform,
        supplierRatePer1000Naira: Number.isFinite(rate) && rate > 0 ? rate : null,
        min: mapped.min ?? null,
        max: mapped.max ?? null,
        stockField: stockKey || null,
        stock: stockKey ? item[stockKey] : null,
        availabilityCheckMode: mapped.availabilityCheckMode,
        rawFields: Object.keys(item || {}).slice(0, 40)
      };
    }).filter((item: any) => item.id);
    const priced = services.filter((item: any) => Number.isFinite(item.supplierRatePer1000Naira));
    const stockReported = services.filter((item: any) => item.stockField);
    return res.json({
      success: true,
      provider: 'Nitro',
      checkedAt: new Date().toISOString(),
      serviceCount: services.length,
      pricedServiceCount: priced.length,
      servicesWithoutPrice: services.length - priced.length,
      stockReportedCount: stockReported.length,
      stockNotSuppliedCount: services.length - stockReported.length,
      categories: [...new Set(services.map((item: any) => item.category).filter(Boolean))].sort(),
      services
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'NITRO_CATALOGUE_FAILED';
    console.error(JSON.stringify({ level: 'error', event: 'NITRO_ADMIN_DIAGNOSTICS_FAILED', message: message.slice(0, 180) }));
    return res.status(502).json({ success: false, error: 'NITRO_CATALOGUE_UNAVAILABLE', message: message.slice(0, 180) });
  }
});

/** Public customer catalogue. Only ordinary link + quantity services can be checked out. */
nitroCheckoutRouter.get('/customer-catalog', requireAuth, async (_req, res) => {
  try {
    const raw = await getLiveServices();
    console.info(JSON.stringify({ level: 'info', event: 'NITRO_CATALOGUE_LOADED', serviceCount: raw.length }));
    const healthSnapshot = await serviceHealth.get();
    const healthById = new Map(healthSnapshot.docs.map(doc => [doc.id, doc.data()]));
    const services = raw.map(item => mapService(item, healthById.get(String(item.service)))).filter(item => item.supplierServiceId && item.name);
    return res.json({
      success: true,
      provider: 'Nitro',
      currency: 'NGN',
      rateUnit: 'per_1000',
      markupPercent: MARKUP_PERCENT,
      services
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'NITRO_CATALOGUE_FAILED';
    console.error(JSON.stringify({ level: 'error', event: 'NITRO_CATALOGUE_FAILED', message: message.slice(0, 180) }));
    return res.status(502).json({ error: 'NITRO_CATALOGUE_UNAVAILABLE', message: message.slice(0, 180) });
  }
});

/** Buy a Nitro service directly from the customer's CLINZY wallet. */
nitroCheckoutRouter.post('/orders/purchase', requireAuth, async (req, res) => {
  const uid = req.user!.uid;
  const email = clean(req.user?.email, 200).toLowerCase();
  try {
    const serviceId = clean(req.body?.serviceId, 40);
    const quantity = Number(req.body?.quantity);
    const link = validateLink(req.body?.link);
    const comments = clean(req.body?.comments, 5000);
    const requestId = clean(req.body?.requestId, 80);
    if (!serviceId || !Number.isSafeInteger(quantity) || quantity < 1 ||
        !/^[a-zA-Z0-9_-]{8,80}$/.test(requestId)) {
      return res.status(400).json({ error: 'INVALID_NITRO_ORDER_DETAILS' });
    }

    const services = await getLiveServices();
    const rawService = services.find(item => String(item.service) === serviceId);
    if (!rawService) return res.status(404).json({ error: 'NITRO_SERVICE_NOT_FOUND' });
    const healthSnap = await serviceHealth.doc(serviceId).get();
    const service = mapService(rawService, healthSnap.exists ? healthSnap.data() : undefined);
    if (!service.availableForCheckout || !service.min || !service.max || !service.supplierRatePer1000Naira) {
      return res.status(409).json({ error: 'NITRO_SERVICE_NOT_AVAILABLE_FOR_CHECKOUT', message: 'This service is not currently eligible for wallet checkout.' });
    }
    if (await supplierOrderPause('nitro')) {
      return res.status(503).json({ error: 'SUPPLIER_LOW_BALANCE', message: 'Nitro supplier funds are critically low. New orders are paused until the supplier balance is topped up and verified.' });
    }
    if (service.requiresComments) {
      const lines = comments.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      if (!comments || lines.length !== quantity || lines.some(line => line.length > 500)) {
        return res.status(400).json({ error: 'NITRO_COMMENTS_REQUIRED', message: `Enter exactly ${quantity.toLocaleString('en-NG')} comments, one per line (maximum 500 characters per comment).` });
      }
    }
    if (quantity < service.min || quantity > service.max) {
      const message = `Quantity must be a whole number between ${service.min.toLocaleString('en-NG')} and ${service.max.toLocaleString('en-NG')} for this Nitro service.`;
      console.warn(JSON.stringify({ level: 'warn', event: 'NITRO_QUANTITY_BLOCKED_BEFORE_CHARGE', serviceId, quantity, min: service.min, max: service.max }));
      return res.status(400).json({ error: 'NITRO_QUANTITY_OUT_OF_RANGE', message, min: service.min, max: service.max });
    }

    const supplierCostKobo = Math.ceil(service.supplierRatePer1000Naira * quantity / 10);
    const customerAmountKobo = Math.ceil(supplierCostKobo * (1 + MARKUP_PERCENT / 100));
    if (!Number.isSafeInteger(customerAmountKobo) || customerAmountKobo < 100) {
      return res.status(400).json({ error: 'NITRO_ORDER_AMOUNT_INVALID' });
    }
    const grossMarginKobo = customerAmountKobo - supplierCostKobo;
    const orderRef = orders.doc();
    const walletRef = db.collection('wallets').doc(uid);
    const requestRef = db.collection('boost_nitro_wallet_requests').doc(uid + '_' + requestId);
    const debitRef = db.collection('wallet_transactions').doc(orderRef.id + '_nitro_wallet_debit');

    let orderId = orderRef.id;
    let balanceAfterKobo = 0;
    let existingRequest = false;
    await db.runTransaction(async transaction => {
      const [requestSnap, walletSnap] = await Promise.all([
        transaction.get(requestRef), transaction.get(walletRef)
      ]);
      if (requestSnap.exists) {
        orderId = String(requestSnap.data()?.orderId || '');
        if (!orderId) throw new Error('NITRO_WALLET_REQUEST_INVALID');
        existingRequest = true;
        balanceAfterKobo = Number(walletSnap.data()?.balanceKobo ?? 0);
        return;
      }
      const balanceKobo = Number(walletSnap.data()?.balanceKobo ?? 0);
      if (!Number.isSafeInteger(balanceKobo) || balanceKobo < 0) throw new Error('INVALID_WALLET_BALANCE');
      if (balanceKobo < customerAmountKobo) {
        const error: any = new Error('WALLET_INSUFFICIENT_FUNDS');
        error.availableKobo = balanceKobo;
        error.requiredKobo = customerAmountKobo;
        throw error;
      }
      balanceAfterKobo = balanceKobo - customerAmountKobo;
      transaction.set(walletRef, {
        currency: 'NGN',
        balanceKobo: balanceAfterKobo,
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
      transaction.create(debitRef, {
        userId: uid,
        type: 'boost_purchase',
        direction: 'debit',
        status: 'success',
        provider: 'clinzy_wallet',
        reference: orderRef.id,
        description: 'CLINZY BOOST · ' + service.name,
        amountKobo: customerAmountKobo,
        amountNaira: fromKobo(customerAmountKobo),
        currency: 'NGN',
        createdAt: FieldValue.serverTimestamp()
      });
      transaction.create(orderRef, {
        userId: uid,
        email,
        supplier: 'Nitro',
        supplierServiceId: serviceId,
        serviceName: service.name,
        platform: service.platform,
        serviceType: service.type,
        link,
        quantity,
        ...(service.requiresComments ? { comments } : {}),
        currency: 'NGN',
        supplierRatePer1000Naira: service.supplierRatePer1000Naira,
        supplierCostKobo,
        supplierCostNaira: fromKobo(supplierCostKobo),
        customerRatePer1000Naira: service.customerRatePer1000Naira,
        customerAmountKobo,
        customerAmountNaira: fromKobo(customerAmountKobo),
        grossMarginKobo,
        grossMarginNaira: fromKobo(grossMarginKobo),
        markupPercent: MARKUP_PERCENT,
        paymentProvider: 'clinzy_wallet',
        paymentStatus: 'paid',
        walletTransactionId: debitRef.id,
        supplierStatus: 'not_submitted',
        status: 'paid_awaiting_supplier',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
      transaction.create(requestRef, {
        userId: uid,
        requestId,
        orderId: orderRef.id,
        createdAt: FieldValue.serverTimestamp()
      });
    });

    const finalOrderId = existingRequest ? orderId : orderRef.id;
    const submitted = await submitPaidOrder(finalOrderId);
    const walletSnap = await walletRef.get();
    const walletBalanceNaira = Number(walletSnap.data()?.balanceKobo ?? balanceAfterKobo) / 100;
    const message = submitted.supplierStatus === 'submitted'
      ? 'Payment taken from your CLINZY wallet and your order has been sent to Nitro.'
      : submitted.supplierStatus === 'refunded_to_wallet'
        ? 'Nitro rejected this order. Your money has been returned to your CLINZY wallet.'
        : submitted.supplierStatus === 'pending_review' || submitted.supplierStatus === 'submitting'
          ? 'Your wallet payment is secured. Nitro confirmation is pending; do not place the order again.'
          : 'Your order status has been updated.';
    return res.status(201).json({
      success: true,
      orderId: finalOrderId,
      supplierOrderId: submitted.supplierOrderId || null,
      supplierStatus: submitted.supplierStatus,
      status: submitted.status,
      amountNaira: fromKobo(customerAmountKobo),
      walletBalanceNaira,
      message
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'NITRO_WALLET_PURCHASE_FAILED';
    if (message === 'WALLET_INSUFFICIENT_FUNDS') {
      const e = error as any;
      return res.status(402).json({
        error: message,
        message: 'Your CLINZY wallet balance is too low. Add funds before buying.',
        availableBalanceNaira: Number(e.availableKobo || 0) / 100,
        requiredAmountNaira: Number(e.requiredKobo || 0) / 100
      });
    }
    if (message === 'INVALID_NITRO_LINK') return res.status(400).json({ error: message });
    if (message === 'NITRO_QUANTITY_OUT_OF_RANGE') return res.status(400).json({ error: message });
    console.error(JSON.stringify({ level: 'error', event: 'NITRO_WALLET_PURCHASE_FAILED', message: message.slice(0, 180) }));
    return res.status(500).json({ error: 'NITRO_WALLET_PURCHASE_FAILED', message: message.slice(0, 160) });
  }
});

/** Create a priced order and initialize a dedicated Flutterwave checkout. */
nitroCheckoutRouter.post('/orders/initialize', requireAuth, async (req, res) => {
  const secret = getSecret();
  if (!secret) return res.status(503).json({ error: 'BOOST_PAYMENT_NOT_CONFIGURED' });
  const email = clean(req.user?.email, 200).toLowerCase();
  if (!email) return res.status(400).json({ error: 'ACCOUNT_EMAIL_REQUIRED' });

  try {
    const serviceId = clean(req.body?.serviceId, 40);
    const quantity = Number(req.body?.quantity);
    const link = validateLink(req.body?.link);
    const comments = clean(req.body?.comments, 5000);
    if (!serviceId || !Number.isSafeInteger(quantity) || quantity < 1) {
      return res.status(400).json({ error: 'INVALID_NITRO_ORDER_DETAILS' });
    }

    const services = await getLiveServices();
    const rawService = services.find(item => String(item.service) === serviceId);
    if (!rawService) return res.status(404).json({ error: 'NITRO_SERVICE_NOT_FOUND' });
    const healthSnap = await serviceHealth.doc(serviceId).get();
    const service = mapService(rawService, healthSnap.exists ? healthSnap.data() : undefined);
    if (!service.availableForCheckout || !service.min || !service.max || !service.supplierRatePer1000Naira) {
      return res.status(409).json({ error: 'NITRO_SERVICE_NOT_AVAILABLE_FOR_CHECKOUT', message: 'This service needs extra order fields or has no verified live price.' });
    }
    if (await supplierOrderPause('nitro')) {
      return res.status(503).json({ error: 'SUPPLIER_LOW_BALANCE', message: 'Nitro supplier funds are not currently verified as safe. New payments are paused until the supplier balance is checked.' });
    }
    if (service.requiresComments) {
      const lines = comments.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      if (!comments || lines.length !== quantity || lines.some(line => line.length > 500)) {
        return res.status(400).json({ error: 'NITRO_COMMENTS_REQUIRED', message: `Enter exactly ${quantity.toLocaleString('en-NG')} comments, one per line (maximum 500 characters per comment).` });
      }
    }
    if (quantity < service.min || quantity > service.max) {
      const message = `Quantity must be a whole number between ${service.min.toLocaleString('en-NG')} and ${service.max.toLocaleString('en-NG')} for this Nitro service.`;
      console.warn(JSON.stringify({ level: 'warn', event: 'NITRO_QUANTITY_BLOCKED_BEFORE_CHARGE', serviceId, quantity, min: service.min, max: service.max }));
      return res.status(400).json({ error: 'NITRO_QUANTITY_OUT_OF_RANGE', message, min: service.min, max: service.max });
    }

    const supplierCostKobo = Math.ceil(service.supplierRatePer1000Naira * quantity / 10);
    const customerAmountKobo = Math.ceil(supplierCostKobo * (1 + MARKUP_PERCENT / 100));
    if (!Number.isSafeInteger(customerAmountKobo) || customerAmountKobo < 100) {
      return res.status(400).json({ error: 'NITRO_ORDER_AMOUNT_INVALID' });
    }
    const grossMarginKobo = customerAmountKobo - supplierCostKobo;
    const reference = 'CLZ-NITRO-' + Date.now() + '-' + randomUUID().replace(/-/g, '');
    const orderRef = orders.doc();
    const amountNaira = fromKobo(customerAmountKobo);

    await orderRef.create({
      userId: req.user!.uid,
      email,
      supplier: 'Nitro',
      supplierServiceId: serviceId,
      serviceName: service.name,
      platform: service.platform,
      serviceType: service.type,
      link,
      quantity,
      ...(service.requiresComments ? { comments } : {}),
      currency: 'NGN',
      supplierRatePer1000Naira: service.supplierRatePer1000Naira,
      supplierCostKobo,
      supplierCostNaira: fromKobo(supplierCostKobo),
      customerRatePer1000Naira: service.customerRatePer1000Naira,
      customerAmountKobo,
      customerAmountNaira: amountNaira,
      grossMarginKobo,
      grossMarginNaira: fromKobo(grossMarginKobo),
      markupPercent: MARKUP_PERCENT,
      paymentProvider: 'flutterwave',
      paymentReference: reference,
      paymentStatus: 'initializing',
      supplierStatus: 'not_submitted',
      status: 'awaiting_payment',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });

    const redirectUrl = 'https://clinzy-api.onrender.com/?boost_nitro_payment=1&boostOrderId=' + encodeURIComponent(orderRef.id);
    const response = await fetch('https://api.flutterwave.com/v3/payments', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tx_ref: reference,
        amount: amountNaira,
        currency: 'NGN',
        redirect_url: redirectUrl,
        customer: { email },
        customizations: {
          title: 'CLINZY BOOST',
          description: 'Nitro social growth service'
        },
        meta: { uid: req.user!.uid, orderId: orderRef.id, purpose: 'boost_nitro_order' }
      }),
      signal: AbortSignal.timeout(20_000)
    });
    const result: any = await response.json();
    if (!response.ok || result.status !== 'success' || !result.data?.link) {
      await orderRef.update({
        paymentStatus: 'initialization_failed',
        status: 'payment_initialization_failed',
        updatedAt: FieldValue.serverTimestamp()
      });
      console.error('CLINZY Nitro Flutterwave initialization response:', result);
      return res.status(502).json({ error: 'NITRO_PAYMENT_INITIALIZATION_FAILED' });
    }

    await orderRef.update({
      paymentStatus: 'pending',
      authorizationUrl: result.data.link,
      updatedAt: FieldValue.serverTimestamp()
    });
    return res.status(201).json({
      success: true,
      orderId: orderRef.id,
      paymentReference: reference,
      amountNaira,
      supplierCostNaira: fromKobo(supplierCostKobo),
      grossMarginNaira: fromKobo(grossMarginKobo),
      markupPercent: MARKUP_PERCENT,
      authorizationUrl: result.data.link
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'NITRO_ORDER_INITIALIZATION_FAILED';
    console.error('CLINZY Nitro order initialization error:', message);
    if (message === 'INVALID_NITRO_LINK') return res.status(400).json({ error: message });
    return res.status(500).json({ error: 'NITRO_ORDER_INITIALIZATION_FAILED', message: message.slice(0, 160) });
  }
});

/** Verify payment against Flutterwave, then submit to Nitro exactly once. */
export async function processNitroWebhookPayment(data: {
  orderId: string;
  userId: string;
  reference: string;
  transactionId: string;
  amountNaira: number;
  currency: string;
  status: string;
}) {
  if (data.status !== 'successful' || data.currency !== 'NGN') throw new Error('NITRO_WEBHOOK_PAYMENT_NOT_SUCCESSFUL');
  const orderRef = orders.doc(clean(data.orderId, 128));
  const snap = await orderRef.get();
  if (!snap.exists) throw new Error('NITRO_WEBHOOK_ORDER_NOT_FOUND');
  const order = snap.data()!;
  if (order.userId !== data.userId || order.paymentReference !== data.reference ||
      toKobo(data.amountNaira) !== Number(order.customerAmountKobo)) {
    throw new Error('NITRO_WEBHOOK_PAYMENT_MISMATCH');
  }
  await db.runTransaction(async transaction => {
    const current = await transaction.get(orderRef);
    if (!current.exists) throw new Error('NITRO_WEBHOOK_ORDER_NOT_FOUND');
    if (current.data()?.paymentStatus === 'paid') return;
    transaction.update(orderRef, {
      paymentStatus: 'paid',
      paymentTransactionId: data.transactionId,
      paidAt: FieldValue.serverTimestamp(),
      status: 'paid_awaiting_supplier',
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  return submitPaidOrder(data.orderId);
}

nitroCheckoutRouter.get('/orders/verify/:orderId', requireAuth, async (req, res) => {
  const secret = getSecret();
  if (!secret) return res.status(503).json({ error: 'BOOST_PAYMENT_NOT_CONFIGURED' });
  const orderId = clean(req.params.orderId, 128);
  const transactionId = clean(req.query.transaction_id, 100);
  if (!orderId || !transactionId) return res.status(400).json({ error: 'NITRO_PAYMENT_REFERENCE_OR_TRANSACTION_ID_MISSING' });

  try {
    const orderRef = orders.doc(orderId);
    const snap = await orderRef.get();
    if (!snap.exists || snap.data()?.userId !== req.user!.uid) return res.status(404).json({ error: 'NITRO_ORDER_NOT_FOUND' });
    const order = snap.data()!;
    if (order.paymentStatus !== 'paid') {
      const response = await fetch('https://api.flutterwave.com/v3/transactions/' + encodeURIComponent(transactionId) + '/verify', {
        headers: { Authorization: 'Bearer ' + secret },
        signal: AbortSignal.timeout(20_000)
      });
      const result: any = await response.json();
      if (!response.ok || result.status !== 'success' || !result.data) return res.status(502).json({ error: 'NITRO_PAYMENT_VERIFICATION_FAILED' });
      const payment = result.data;
      if (String(payment.id) !== transactionId ||
          payment.tx_ref !== order.paymentReference ||
          payment.currency !== 'NGN' ||
          toKobo(Number(payment.amount)) !== Number(order.customerAmountKobo) ||
          (payment.customer?.email && String(payment.customer.email).toLowerCase() !== String(order.email).toLowerCase()) ||
          payment.meta?.uid !== req.user!.uid ||
          payment.meta?.orderId !== orderId ||
          payment.meta?.purpose !== 'boost_nitro_order') {
        return res.status(400).json({ error: 'NITRO_PAYMENT_DETAILS_MISMATCH' });
      }
      if (payment.status !== 'successful') {
        return res.json({ success: true, paymentStatus: String(payment.status || 'pending'), supplierStatus: order.supplierStatus });
      }
      await db.runTransaction(async transaction => {
        const current = await transaction.get(orderRef);
        if (!current.exists || current.data()?.userId !== req.user!.uid) throw new Error('NITRO_ORDER_NOT_FOUND');
        if (current.data()?.paymentStatus === 'paid') return;
        transaction.update(orderRef, {
          paymentStatus: 'paid',
          paymentTransactionId: transactionId,
          paidAt: FieldValue.serverTimestamp(),
          status: 'paid_awaiting_supplier',
          updatedAt: FieldValue.serverTimestamp()
        });
      });
    }

    const submitted = await submitPaidOrder(orderId);
    return res.json({
      success: true,
      paymentStatus: 'paid',
      supplierStatus: submitted.supplierStatus,
      status: submitted.status,
      supplierOrderId: submitted.supplierOrderId || null,
      message: submitted.supplierStatus === 'submitted'
        ? 'Payment verified and your order has been submitted to Nitro.'
        : submitted.supplierStatus === 'refund_initiated'
          ? 'Nitro rejected the order and Flutterwave refund was initiated. Refunds can take 3–15 working days; do not pay again.'
          : submitted.supplierStatus === 'refund_required'
            ? 'Nitro rejected the order. CLINZY could not confirm refund initiation, so it is flagged for refund review. Do not pay again.'
            : submitted.supplierStatus === 'pending_review'
            ? 'Payment verified. Nitro submission needs a safety check; do not pay again.'
            : 'Payment verified. Your order is being processed.'
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'NITRO_PAYMENT_VERIFICATION_FAILED';
    console.error('CLINZY Nitro payment verification error:', message);
    return res.status(500).json({ error: 'NITRO_PAYMENT_VERIFICATION_FAILED' });
  }
});

nitroCheckoutRouter.get('/admin/orders', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const snapshot = await orders.limit(150).get();
    const items = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }))
      .sort((a: any, b: any) => {
        const time = (value: any) => value?.toMillis ? value.toMillis() : 0;
        return time(b.createdAt) - time(a.createdAt);
      });
    return res.json({ success: true, orders: items });
  } catch (error) {
    console.error('CLINZY Nitro admin order list error:', error);
    return res.status(500).json({ error: 'NITRO_ADMIN_ORDERS_LOAD_FAILED' });
  }
});

nitroCheckoutRouter.get('/orders/mine', requireAuth, async (req, res) => {
  try {
    const snapshot = await orders.where('userId', '==', req.user!.uid).limit(50).get();
    let docs = snapshot.docs.slice().sort((a, b) => {
      const time = (value: any) => value?.toMillis ? value.toMillis() : 0;
      return time(b.data().createdAt) - time(a.data().createdAt);
    });

    // Refresh at most five stale supplier orders per page load. Nitro allows
    // 60 API requests/minute; the per-order timestamp prevents rapid repeats.
    const candidates = docs.filter(doc => {
      const data = doc.data();
      return Boolean(data.supplierOrderId) &&
        ['submitted', 'processing'].includes(String(data.supplierStatus || '').toLowerCase());
    }).slice(0, 5);
    // Do not hold the customer's order-history response open while Nitro responds.
    // Refresh a small batch in the background; subsequent page refreshes show the latest statuses.
    for (const doc of candidates) {
      void refreshNitroOrderStatus(doc.id, doc.data()).catch(async statusError => {
        const message = statusError instanceof Error ? statusError.message : 'NITRO_STATUS_CHECK_FAILED';
        await doc.ref.update({
          supplierStatusCheckedAt: FieldValue.serverTimestamp(),
          supplierStatusCheckError: message.slice(0, 160),
          updatedAt: FieldValue.serverTimestamp()
        }).catch(() => undefined);
        console.warn(JSON.stringify({
          level: 'warn', event: 'NITRO_ORDER_STATUS_CHECK_FAILED',
          orderId: doc.id, error: message.slice(0, 160)
        }));
      });
    }

    const refreshed = await orders.where('userId', '==', req.user!.uid).limit(50).get();
    const items = refreshed.docs.map(doc => ({ id: doc.id, ...doc.data() }))
      .sort((a: any, b: any) => {
        const time = (value: any) => value?.toMillis ? value.toMillis() : 0;
        return time(b.createdAt) - time(a.createdAt);
      });
    return res.json({ success: true, orders: items });
  } catch (error) {
    console.error('CLINZY Nitro order list error:', error);
    return res.status(500).json({ error: 'NITRO_ORDERS_LOAD_FAILED' });
  }
});
