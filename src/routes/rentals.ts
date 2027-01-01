
import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth } from '../middleware/auth';
import { supplierOrderPause } from './supplier-management';

import {
  getSocioServices,
  getSocioCountries,
  getSocioPrices,
  purchaseSocioNumber,
  getSocioRental,
  cancelSocioRental,
  finishSocioRental
} from '../providers/sociosms';

export const rentalsRouter = Router();

const MARKUP_PERCENT = 20;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function getArray(result: any, key: string): any[] {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.[key])) return result[key];
  if (Array.isArray(result?.data?.[key])) return result.data[key];
  if (Array.isArray(result?.data)) return result.data;
  return [];
}

function customerPriceKobo(providerPriceNgn: number): number {
  if (!Number.isFinite(providerPriceNgn) || providerPriceNgn <= 0) {
    throw new Error('Invalid SocioSMS price.');
  }

  return Math.ceil(providerPriceNgn * 100 * (1 + MARKUP_PERCENT / 100));
}

function getRentalObjects(result: any): any[] {
  const found: any[] = [];
  const seen = new Set<any>();

  const visit = (value: any, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 7 || seen.has(value)) return;
    seen.add(value);
    if (!Array.isArray(value)) found.push(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
    } else {
      for (const [key, child] of Object.entries(value)) {
        // Avoid traversing unrelated bulky metadata while covering all
        // common SocioSMS data, rental, result, message and SMS envelopes.
        if (['data', 'rental', 'result', 'payload', 'response', 'message',
             'messages', 'sms', 'items', 'results'].includes(key.toLowerCase())) {
          visit(child, depth + 1);
        }
      }
    }
  };

  visit(result);
  return found;
}

function getRentalObject(result: any): any {
  const objects = getRentalObjects(result);
  return objects.find(value =>
    'status' in value || 'code' in value || 'otp' in value ||
    'sms_code' in value || 'verification_code' in value ||
    'phone' in value || 'phone_number' in value
  ) || objects[0] || {};
}

function getRentalId(result: any): string | null {
  const rental = getRentalObject(result);
  const value = rental?.id ?? rental?.rental_id ?? rental?.rentalId;

  return value == null || !String(value).trim()
    ? null
    : String(value).trim();
}

function getPhone(result: any): string | null {
  const keys = ['phone', 'phone_number', 'phoneNumber', 'number', 'msisdn'];
  for (const rental of getRentalObjects(result)) {
    for (const key of keys) {
      const value = rental?.[key];
      if (value != null && String(value).trim()) return String(value).trim();
    }
  }
  return null;
}

function getStatus(result: any): string {
  for (const rental of getRentalObjects(result)) {
    if (rental?.status != null && String(rental.status).trim()) {
      return String(rental.status).toLowerCase();
    }
  }
  return 'waiting';
}

function getCode(result: any): string | null {
  const keys = [
    'code', 'otp', 'sms_code', 'smsCode', 'verification_code',
    'verificationCode', 'otp_code', 'otpCode'
  ];
  for (const rental of getRentalObjects(result)) {
    for (const key of keys) {
      const value = rental?.[key];
      if (value != null && String(value).trim()) return String(value).trim();
    }
  }
  return null;
}

function getMessage(result: any): string | null {
  const keys = ['sms', 'sms_text', 'sms_message', 'text', 'body', 'content'];
  for (const rental of getRentalObjects(result)) {
    for (const key of keys) {
      const value = rental?.[key];
      if (value == null) continue;
      if (typeof value === 'object') {
        const nested = value.text ?? value.body ?? value.message ?? value.content;
        if (nested != null && String(nested).trim()) return String(nested).trim();
      } else if (String(value).trim()) {
        return String(value).trim();
      }
    }
    // Some supplier responses put the SMS text in a generic message field.
    const generic = rental?.message;
    if (typeof generic === 'string' && generic.trim()) return generic.trim();
  }
  return null;
}


/** Only explicit SMS-delivery timestamps count as proof of message freshness.
 * Rental/event created_at values are deliberately not treated as SMS arrival times.
 */
function getSmsReceivedAt(value: any): Date | null {
  const timestampKeys = new Set([
    'received_at', 'sms_received_at', 'message_received_at',
    'code_received_at', 'otp_received_at', 'delivered_at'
  ]);
  const seen = new Set<any>();
  const visit = (node: any, depth = 0): Date | null => {
    if (!node || typeof node !== 'object' || depth > 8 || seen.has(node)) return null;
    seen.add(node);
    for (const [key, child] of Object.entries(node)) {
      if (timestampKeys.has(key.toLowerCase()) && child != null) {
        const date = child instanceof Date ? child : new Date(
          typeof child === 'number' && child < 100000000000
            ? child * 1000
            : String(child)
        );
        if (Number.isFinite(date.getTime())) return date;
      }
    }
    for (const child of Object.values(node)) {
      const found = visit(child, depth + 1);
      if (found) return found;
    }
    return null;
  };
  return visit(value);
}

function getRentalCreatedAtMillis(value: any): number | null {
  const createdAt = value?.createdAt;
  if (createdAt && typeof createdAt.toMillis === 'function') return createdAt.toMillis();
  const parsed = createdAt instanceof Date ? createdAt : new Date(createdAt);
  return Number.isFinite(parsed.getTime()) ? parsed.getTime() : null;
}

function getSocioErrorDetails(error: unknown): any | null {
  if (!(error instanceof Error)) return null;

  try {
    return JSON.parse(error.message);
  } catch {
    return null;
  }
}

function isNoNumbersRejection(error: unknown): boolean {
  const details = getSocioErrorDetails(error);
  const providerError = details?.response?.error;
  const code = String(providerError?.code || '').toLowerCase();
  const message = String(providerError?.message || '').toLowerCase();

  return details?.provider === 'SocioSMS' &&
    Number(details?.status) === 503 &&
    (code === 'no_numbers' || message === 'provider_no_number');
}

function isConfirmedRejection(error: unknown): boolean {
  const details = getSocioErrorDetails(error);
  if (!details || details.provider !== 'SocioSMS') return false;

  return (
    [400, 401, 402, 403, 404, 422].includes(Number(details.status)) ||
    isNoNumbersRejection(error)
  );
}

// ======================================================
// SERVICES
// GET /v1/rentals/sociosms/services
// ======================================================

rentalsRouter.get(
  '/sociosms/services',
  requireAuth,
  async (_req, res, next) => {
    try {
      const result = await getSocioServices();

      return res.json({
        success: true,
        provider: 'SocioSMS',
        services: getArray(result, 'services')
      });
    } catch (error) {
      console.error('SOCIOSMS SERVICES ERROR:', errorMessage(error));
      next(error);
    }
  }
);

// ======================================================
// COUNTRIES
// GET /v1/rentals/sociosms/countries?service=...
// ======================================================

rentalsRouter.get(
  '/sociosms/countries',
  requireAuth,
  async (req, res, next) => {
    try {
      const service = String(req.query.service || '').trim();

      if (!service || service.length > 100) {
        return res.status(400).json({
          error: 'SERVICE_REQUIRED'
        });
      }

      const result = await getSocioCountries(service);

      return res.json({
        success: true,
        provider: 'SocioSMS',
        service,
        countries: getArray(result, 'countries')
      });
    } catch (error) {
      console.error('SOCIOSMS COUNTRIES ERROR:', errorMessage(error));
      next(error);
    }
  }
);

// ======================================================
// PRICES
// GET /v1/rentals/sociosms/prices?service=...&country=...
// ======================================================

rentalsRouter.get(
  '/sociosms/prices',
  requireAuth,
  async (req, res, next) => {
    try {
      const service = String(req.query.service || '').trim();
      const country = String(req.query.country || '').trim();

      if (!service || !country) {
        return res.status(400).json({
          error: 'SERVICE_AND_COUNTRY_REQUIRED'
        });
      }

      const result = await getSocioPrices(service, country);

      const servers = getArray(result, 'servers').map((item: any) => {
        const supplierPrice = Number(item.price_ngn || 0);

        return {
          ...item,
          currency: 'NGN',
          customer_price_ngn:
            Number.isFinite(supplierPrice) && supplierPrice > 0
              ? customerPriceKobo(supplierPrice) / 100
              : null,
          markup_percent: MARKUP_PERCENT
        };
      });

      return res.json({
        success: true,
        provider: 'SocioSMS',
        service,
        country,
        currency: 'NGN',
        servers
      });
    } catch (error) {
      console.error('SOCIOSMS PRICES ERROR:', errorMessage(error));
      next(error);
    }
  }
);

async function releaseSocioWalletReservation(
  orderRef: FirebaseFirestore.DocumentReference,
  walletRef: FirebaseFirestore.DocumentReference,
  uid: string,
  amountKobo: number,
  orderId: string,
  reason: string
) {
  const reserveRef = db.collection('wallet_transactions').doc(orderId + '_reserve');
  const releaseRef = db.collection('wallet_transactions').doc(orderId + '_release');
  await db.runTransaction(async transaction => {
    const [orderSnap, walletSnap, reserveSnap, releaseSnap] = await Promise.all([
      transaction.get(orderRef), transaction.get(walletRef),
      transaction.get(reserveRef), transaction.get(releaseRef)
    ]);
    if (!orderSnap.exists || !reserveSnap.exists || reserveSnap.data()?.status !== 'held' || releaseSnap.exists) return;
    const balance = Number(walletSnap.data()?.balanceKobo ?? 0);
    if (!Number.isSafeInteger(balance) || balance < 0) throw new Error('SOCIOSMS_INVALID_WALLET_BALANCE');
    transaction.set(walletRef, { currency: 'NGN', balanceKobo: balance + amountKobo, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    transaction.update(reserveRef, { status: 'released', releasedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    transaction.create(releaseRef, {
      userId: uid, type: 'otp_purchase_release', provider: 'sociosms',
      amountKobo, status: 'completed', orderId, reason: reason.slice(0, 300),
      createdAt: FieldValue.serverTimestamp()
    });
    transaction.update(orderRef, { status: 'failed', charged: false, failureReason: reason.slice(0, 1000), updatedAt: FieldValue.serverTimestamp() });
  });
}

// ======================================================
// PURCHASE NUMBER
// POST /v1/rentals/sociosms/purchase
// ======================================================

rentalsRouter.post(
  '/sociosms/purchase',
  requireAuth,
  async (req, res, next) => {
    const uid = req.user!.uid;

    try {
      const service = String(req.body?.service || '').trim();
      const country = String(req.body?.country || '').trim();
      const server = String(req.body?.server || '').trim();
      const idempotencyKey = String(req.body?.idempotencyKey || '');

      const maxPriceNgn =
        req.body?.maxPriceNgn === undefined
          ? undefined
          : Number(req.body.maxPriceNgn);

      if (
        !service ||
        !country ||
        service.length > 100 ||
        country.length > 20 ||
        (server && !/^[A-F]$/i.test(server)) ||
        !/^[a-zA-Z0-9_-]{12,80}$/.test(idempotencyKey) ||
        (
          maxPriceNgn !== undefined &&
          (!Number.isFinite(maxPriceNgn) || maxPriceNgn <= 0)
        )
      ) {
        return res.status(400).json({
          error: 'INVALID_PURCHASE_DETAILS'
        });
      }

      const orderId = `${uid}_${idempotencyKey}`;

      const orderRef = db.collection('rental_orders').doc(orderId);
      const walletRef = db.collection('wallets').doc(uid);
      const debitRef = db.collection('wallet_transactions')
        .doc(`${orderId}_debit`);
      const reserveRef = db.collection('wallet_transactions')
        .doc(`${orderId}_reserve`);
      const rentalRef = db.collection('rentals').doc(orderId);

      const previous = await orderRef.get();

      if (previous.exists) {
        const data = previous.data() || {};

        return res.status(200).json({
          success: data.status === 'completed',
          orderId,
          status: data.status,
          rentalId: data.rentalId || null,
          phoneNumber: data.phoneNumber || null,
          charged: data.status === 'completed',
          message: 'This purchase request was already submitted. Do not retry.'
        });
      }

      const priceResult = await getSocioPrices(service, country);
      const offers = getArray(priceResult, 'servers');

      const selectedOffer = offers.find((item: any) =>
        server
          ? String(item.server || '').toUpperCase() === server.toUpperCase()
          : true
      );

      if (!selectedOffer) {
        return res.status(409).json({
          error: 'SOCIOSMS_OFFER_UNAVAILABLE'
        });
      }

      // A selected server with an explicit zero stock count must never
      // proceed to wallet reservation or supplier purchase.
      const rawStock =
        selectedOffer.stock ??
        selectedOffer.count ??
        selectedOffer.available ??
        selectedOffer.quantity;
      const selectedStock =
        rawStock === undefined || rawStock === null || rawStock === ''
          ? null
          : Number(rawStock);

      if (selectedStock !== null && Number.isFinite(selectedStock) && selectedStock <= 0) {
        return res.status(409).json({
          error: 'SOCIOSMS_OFFER_OUT_OF_STOCK',
          message: 'No numbers are available for this specific server and price. Your wallet was not charged.'
        });
      }
      if (await supplierOrderPause('sociosms')) {
        return res.status(503).json({ error: 'SUPPLIER_LOW_BALANCE', message: 'SocioSMS supplier funds are critically low. New number purchases are paused until the balance is topped up and verified.' });
      }

      const supplierPriceNgn = Number(selectedOffer.price_ngn);

      if (!Number.isFinite(supplierPriceNgn) || supplierPriceNgn <= 0) {
        return res.status(502).json({
          error: 'SOCIOSMS_PRICE_UNAVAILABLE'
        });
      }

      if (
        maxPriceNgn !== undefined &&
        supplierPriceNgn > maxPriceNgn
      ) {
        return res.status(409).json({
          error: 'PRICE_LIMIT_EXCEEDED',
          supplierPriceNgn
        });
      }

      const chargeKobo = customerPriceKobo(supplierPriceNgn);

      const reservation = await db.runTransaction(async transaction => {
        const orderDoc = await transaction.get(orderRef);
        const walletDoc = await transaction.get(walletRef);
        const reserveDoc = await transaction.get(reserveRef);

        if (orderDoc.exists || reserveDoc.exists) {
          return {
            existing: true,
            order: orderDoc.data()
          };
        }

        const balance = Number(walletDoc.data()?.balanceKobo ?? 0);

        if (!Number.isFinite(balance) || balance < chargeKobo) {
          return {
            insufficient: true,
            balance: Number.isFinite(balance) ? balance : 0
          };
        }

        transaction.set(walletRef, {
          currency: 'NGN', balanceKobo: balance - chargeKobo,
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });
        transaction.create(reserveRef, {
          userId: uid, type: 'otp_purchase_reserve', provider: 'sociosms',
          amountKobo: chargeKobo, status: 'held', orderId,
          createdAt: FieldValue.serverTimestamp()
        });
        transaction.create(orderRef, {
          userId: uid,
          provider: 'sociosms',
          serviceSlug: service,
          countryId: country,
          server: server || selectedOffer.server || null,
          providerPriceNgn: supplierPriceNgn,
          markupPercent: MARKUP_PERCENT,
          amountKobo: chargeKobo,
          status: 'supplier_processing',
          createdAt: FieldValue.serverTimestamp()
        });

        return {
          insufficient: false
        };
      });

      if (reservation.existing) {
        const data = reservation.order || {};

        return res.status(200).json({
          success: data.status === 'completed',
          orderId,
          status: data.status,
          rentalId: data.rentalId || null,
          phoneNumber: data.phoneNumber || null
        });
      }

      if (reservation.insufficient) {
        return res.status(400).json({
          error: 'INSUFFICIENT_WALLET_BALANCE',
          balanceNaira: Number(reservation.balance ?? 0) / 100,
          requiredNaira: chargeKobo / 100
        });
      }

      let providerResult: any;

      try {
        providerResult = await purchaseSocioNumber(
          service,
          country,
          server || String(selectedOffer.server || ''),
          maxPriceNgn
        );
      } catch (providerError) {
        const message = errorMessage(providerError);

        console.error('SOCIOSMS PURCHASE ERROR:', message);

        if (isConfirmedRejection(providerError)) {
          await releaseSocioWalletReservation(orderRef, walletRef, uid, chargeKobo, orderId, message);

          if (isNoNumbersRejection(providerError)) {
            return res.status(409).json({
              success: false,
              error: 'SOCIOSMS_NO_NUMBERS',
              orderId,
              status: 'failed',
              charged: false,
              message: 'No numbers are currently available on this server. Your CLINZY wallet was not charged. Please choose another server or refresh live stock.'
            });
          }

          return res.status(502).json({
            success: false,
            orderId,
            status: 'failed',
            charged: false,
            message: 'SocioSMS rejected the purchase. Your CLINZY wallet was not charged.'
          });
        }

        await orderRef.update({
          status: 'pending_review',
          failureReason: message.slice(0, 1000),
          updatedAt: FieldValue.serverTimestamp()
        });

        return res.status(202).json({
          success: false,
          orderId,
          status: 'pending_review',
          charged: false, walletReserved: true,
          message: 'Supplier response is uncertain. The order amount is reserved, not captured, while CLINZY checks the result. Do not retry.'
        });
      }

      const providerRentalId = getRentalId(providerResult);
      const phoneNumber = getPhone(providerResult);

      const actualSupplierPrice = Number(
        getRentalObject(providerResult)?.price_ngn ??
        getRentalObject(providerResult)?.price ??
        0
      );

      const finalSupplierPrice =
        Number.isFinite(actualSupplierPrice) && actualSupplierPrice > 0
          ? actualSupplierPrice
          : supplierPriceNgn;

      const finalChargeKobo = customerPriceKobo(finalSupplierPrice);

      if (!providerRentalId || !phoneNumber) {
        await orderRef.update({
          status: 'pending_review',
          providerRentalId: providerRentalId || null,
          phoneNumber: phoneNumber || null,
          failureReason: 'SocioSMS returned an incomplete rental response.',
          updatedAt: FieldValue.serverTimestamp()
        });

        return res.status(202).json({
          success: false,
          orderId,
          status: 'pending_review',
          charged: false, walletReserved: true,
          message: 'Supplier response needs checking. The order amount is reserved, not captured, while CLINZY checks the result. Do not retry.'
        });
      }

      const completion = await db.runTransaction(async transaction => {
        const latestOrder = await transaction.get(orderRef);
        const latestWallet = await transaction.get(walletRef);
        const existingRental = await transaction.get(rentalRef);
        const existingDebit = await transaction.get(debitRef);
        const existingReserve = await transaction.get(reserveRef);

        if (!latestOrder.exists) {
          throw new Error('SOCIOSMS_LOCAL_ORDER_NOT_FOUND');
        }

        if (
          latestOrder.data()?.status === 'completed' &&
          existingRental.exists
        ) {
          return {
            completed: true,
            insufficient: false
          };
        }

        const balance = Number(latestWallet.data()?.balanceKobo ?? 0);
        const reservedKobo = Number(existingReserve.data()?.amountKobo ?? 0);
        if (!existingDebit.exists && (!existingReserve.exists || existingReserve.data()?.status !== 'held')) {
          throw new Error('SOCIOSMS_WALLET_RESERVATION_MISSING');
        }
        const adjustmentKobo = reservedKobo - finalChargeKobo;
        if (!existingDebit.exists && adjustmentKobo < 0 &&
            (!Number.isSafeInteger(balance) || balance < Math.abs(adjustmentKobo))) {
          if (!existingRental.exists) {
            transaction.create(rentalRef, {
              userId: uid, provider: 'sociosms', providerRentalId,
              serviceSlug: service, countryId: country,
              server: server || selectedOffer.server || null, phoneNumber,
              providerPriceNgn: finalSupplierPrice, amountKobo: finalChargeKobo,
              status: 'pending_review', orderId, createdAt: FieldValue.serverTimestamp()
            });
          }
          transaction.update(orderRef, {
            status: 'pending_review', rentalId: rentalRef.id,
            providerRentalId, phoneNumber,
            failureReason: 'Supplier final price exceeded the reserved wallet amount.',
            updatedAt: FieldValue.serverTimestamp()
          });
          return { completed: false, insufficient: true, balance: Number.isFinite(balance) ? balance : 0 };
        }
        if (!existingDebit.exists) {
          if (adjustmentKobo !== 0) {
            transaction.set(walletRef, {
              balanceKobo: balance + adjustmentKobo,
              updatedAt: FieldValue.serverTimestamp()
            }, { merge: true });
          }
          transaction.update(reserveRef, {
            status: 'captured', capturedAmountKobo: finalChargeKobo,
            capturedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
          });
          transaction.create(debitRef, {
            userId: uid, type: 'otp_purchase', provider: 'sociosms',
            amountKobo: finalChargeKobo, status: 'completed', orderId,
            createdAt: FieldValue.serverTimestamp()
          });
        }

        if (!existingRental.exists) {
            transaction.create(rentalRef, {
              userId: uid,
              provider: 'sociosms',
              providerRentalId,
              serviceSlug: service,
              countryId: country,
              server: server || selectedOffer.server || null,
              phoneNumber,
              providerPriceNgn: finalSupplierPrice,
              amountKobo: finalChargeKobo,
              status: 'pending_review',
              orderId,
              createdAt: FieldValue.serverTimestamp()
            });
          }

          transaction.update(orderRef, {
            status: 'pending_review',
            rentalId: rentalRef.id,
            providerRentalId,
            phoneNumber,
            failureReason: 'Wallet balance changed before debit.',
            updatedAt: FieldValue.serverTimestamp()
          });

          return {
            completed: false,
            insufficient: true,
            balance: Number.isFinite(balance) ? balance : 0
          };
        }

        if (!existingDebit.exists) {
          transaction.set(walletRef, {
            balanceKobo: balance - finalChargeKobo,
            updatedAt: FieldValue.serverTimestamp()
          }, { merge: true });

          transaction.create(debitRef, {
            userId: uid,
            type: 'otp_purchase',
            provider: 'sociosms',
            amountKobo: finalChargeKobo,
            status: 'completed',
            orderId,
            createdAt: FieldValue.serverTimestamp()
          });
        }

        if (!existingRental.exists) {
          transaction.create(rentalRef, {
            userId: uid,
            provider: 'sociosms',
            providerRentalId,
            serviceSlug: service,
            countryId: country,
            server: server || selectedOffer.server || null,
            phoneNumber,
            providerPriceNgn: finalSupplierPrice,
            amountKobo: finalChargeKobo,
            status: getStatus(providerResult),
            orderId,
            createdAt: FieldValue.serverTimestamp()
          });
        }

        transaction.update(orderRef, {
          status: 'completed',
          rentalId: rentalRef.id,
          providerRentalId,
          phoneNumber,
          providerPriceNgn: finalSupplierPrice,
          amountKobo: finalChargeKobo,
          completedAt: FieldValue.serverTimestamp()
        });

        return {
          completed: true,
          insufficient: false
        };
      });

      if (completion.insufficient) {
        return res.status(202).json({
          success: false,
          orderId,
          status: 'pending_review',
          rentalId: rentalRef.id,
          phoneNumber,
          charged: false,
          message: 'Supplier created the number, but the wallet balance changed. This order needs review.'
        });
      }

      return res.json({
        success: true,
        provider: 'SocioSMS',
        orderId,
        rentalId: rentalRef.id,
        providerRentalId,
        phoneNumber,
        status: getStatus(providerResult),
        supplierPriceNgn: finalSupplierPrice,
        chargedKobo: finalChargeKobo,
        chargedNaira: finalChargeKobo / 100,
        currency: 'NGN'
      });
    } catch (error) {
      console.error('CLINZY SOCIOSMS PURCHASE ERROR:', errorMessage(error));
      next(error);
    }
  }
);

// ======================================================
// CUSTOMER NUMBERS
// GET /v1/rentals/mine
// Includes the actual saved purchase price.
// ======================================================

rentalsRouter.get('/mine', requireAuth, async (req, res, next) => {
  try {
    const snapshot = await db.collection('rentals')
      .where('userId', '==', req.user!.uid)
      .limit(50)
      .get();

    const rentals = snapshot.docs.map(doc => {
      const data = doc.data();

      return {
        id: doc.id,
        phoneNumber: data.phoneNumber || null,
        provider: data.provider || null,
        serviceSlug: data.serviceSlug || null,
        countryId: data.countryId || null,
        server: data.server || null,

        // Actual amount charged, stored in kobo.
        amountKobo:
          Number.isFinite(Number(data.amountKobo))
            ? Number(data.amountKobo)
            : null,

        // Supplier's original price, in NGN.
        providerPriceNgn:
          Number.isFinite(Number(data.providerPriceNgn))
            ? Number(data.providerPriceNgn)
            : null,

        status: data.status || 'waiting',
        // Preserve a verified SMS as rental history even after the rental expires or closes.
        // Terminal status stops new SMS polling; it must not erase a code already received.
        code: data.messageFreshness === 'verified' ? (data.code || null) : null,
        message: data.messageFreshness === 'verified' ? (data.message || null) : null,
        messageFreshness: data.messageFreshness || null,
        messageReceivedAt: data.messageReceivedAt || null,
        createdAt: data.createdAt || null,
        updatedAt: data.updatedAt || null
      };
    });

    return res.json({
      success: true,
      rentals
    });
  } catch (error) {
    console.error('CLINZY MY NUMBERS ERROR:', errorMessage(error));
    next(error);
  }
});

// ======================================================
// RETRIEVE SMS / OTP
// GET /v1/rentals/:rentalId/messages
// ======================================================

rentalsRouter.get(
  '/:rentalId/messages',
  requireAuth,
  async (req, res, next) => {
    try {
      const rentalRef = db.collection('rentals').doc(req.params.rentalId);
      const rentalDoc = await rentalRef.get();

      if (
        !rentalDoc.exists ||
        rentalDoc.data()?.userId !== req.user!.uid
      ) {
        return res.status(404).json({
          error: 'RENTAL_NOT_FOUND'
        });
      }

      const rental = rentalDoc.data()!;

      if (
        rental.provider !== 'sociosms' ||
        !rental.providerRentalId
      ) {
        return res.status(400).json({
          error: 'INVALID_SOCIOSMS_RENTAL'
        });
      }

      const savedStatus = String(rental.status || '').toLowerCase();

      // Even after expiry/cancellation, check this exact supplier rental once
      // more: an SMS may have arrived just before the terminal transition.
      // Only refunded/failed records stop polling completely.
      if (['refunded', 'failed'].includes(savedStatus)) {
        return res.json({
          success: true,
          provider: 'SocioSMS',
          status: savedStatus,
          phoneNumber: rental.phoneNumber || null,
          // Return only the previously verified SMS as read-only rental history.
          // No new polling occurs for a terminal rental.
          code: rental.messageFreshness === 'verified' ? (rental.code || null) : null,
          message: rental.messageFreshness === 'verified' ? (rental.message || null) : null,
          sms: rental.messageFreshness === 'verified' ? (rental.message || null) : null,
          expiresAt: rental.expiresAt || null
        });
      }

      let result: any;
      try {
        result = await getSocioRental(String(rental.providerRentalId));
      } catch (providerError) {
        const details = getSocioErrorDetails(providerError);
        const providerStatus = Number(details?.status);
        const providerCode = String(
          details?.response?.error?.code ||
          details?.response?.code ||
          (providerStatus ? 'HTTP_' + providerStatus : 'SUPPLIER_REQUEST_FAILED')
        ).slice(0, 80);
        const diagnostic = {
          providerLastCheckAt: FieldValue.serverTimestamp(),
          providerLastCheckError: providerCode,
          providerLastHttpStatus: Number.isFinite(providerStatus) ? providerStatus : null,
          providerLastCheckTimedOut: /timed out/i.test(errorMessage(providerError))
        };
        await rentalRef.update({
          ...diagnostic,
          updatedAt: FieldValue.serverTimestamp()
        });
        console.error('CLINZY SOCIOSMS RENTAL POLL FAILED:', {
          rentalId: rentalRef.id,
          providerHttpStatus: diagnostic.providerLastHttpStatus,
          providerErrorCode: providerCode,
          timedOut: diagnostic.providerLastCheckTimedOut
        });
        return res.status(502).json({
          success: false,
          provider: 'SocioSMS',
          error: 'SOCIOSMS_RENTAL_CHECK_FAILED',
          message: 'Could not check this number with SocioSMS. CLINZY will keep the rental status unchanged; try again shortly.'
        });
      }

      const current = getRentalObject(result);
      const code = getCode(result);
      const message = getMessage(result);
      const supplierStatus = getStatus(result);
      // Safe OTP delivery diagnostics: never log the OTP or SMS body.
      console.info('CLINZY SOCIOSMS OTP CHECK:', {
        rentalId: rentalRef.id,
        supplierStatus: supplierStatus || null,
        hasCode: Boolean(code),
        hasMessage: Boolean(message),
        responseFields: Object.keys(current || {}).slice(0, 30)
      });
      const phoneNumber = getPhone(result) || rental.phoneNumber;
      const smsReceivedAt = getSmsReceivedAt(result);
      const rentalCreatedAt = getRentalCreatedAtMillis(rental);
      const staleSms = Boolean(
        (code || message) && smsReceivedAt && rentalCreatedAt !== null &&
        smsReceivedAt.getTime() < rentalCreatedAt - 5000
      );
      // SocioSMS documents status="received" as authoritative confirmation
      // that an SMS arrived. Its rental GET response does not guarantee a
      // dedicated SMS timestamp, so do not hide a supplier-confirmed OTP
      // merely because received_at is absent.
      // This response is fetched by this exact SocioSMS rental ID. If it
      // contains an OTP/SMS body, it is authoritative for this rental even
      // when the supplier has already moved its status to expired/cancelled.
      const supplierConfirmsSms = Boolean(code || message);
      const messageFreshness = !(code || message)
        ? (rental.messageFreshness || null)
        : staleSms ? 'stale'
          : (supplierConfirmsSms || smsReceivedAt) ? 'verified' : 'unverified';
      const unverifiedSms = Boolean((code || message) && !staleSms && !supplierConfirmsSms && !smsReceivedAt);
      const status = staleSms || unverifiedSms
        ? 'waiting'
        : code || message
          ? (supplierStatus === 'waiting' || supplierStatus === 'cancelling' ? 'received' : supplierStatus)
          : supplierStatus;

      const update: Record<string, any> = {
        status,
        providerLastCheckAt: FieldValue.serverTimestamp(),
        providerLastCheckError: null,
        providerLastHttpStatus: 200,
        providerLastSupplierStatus: supplierStatus,
        providerLastResponseFields: Object.keys(current || {}).slice(0, 30),
        updatedAt: FieldValue.serverTimestamp()
      };

      if (code || message) {
        update.messageFreshness = messageFreshness;
        update.messageReceivedAt = smsReceivedAt || null;
        update.messageFreshnessCheckedAt = FieldValue.serverTimestamp();
        // Clear prior values first: never pair a new code with an old SMS body.
        update.code = null;
        update.message = null;
        // Never store or expose an OTP unless its SMS arrival time is verifiable.
        if (!staleSms && !unverifiedSms) {
          update.code = code || null;
          update.message = message || null;
        }
      }
      if (phoneNumber) update.phoneNumber = phoneNumber;

      await rentalRef.update(update);

      return res.json({
        success: true,
        provider: 'SocioSMS',
        status,
        phoneNumber,
        code: (staleSms || unverifiedSms) ? null : ((code || message) ? (code || null) : (rental.messageFreshness === 'verified' ? (rental.code || null) : null)),
        message: (staleSms || unverifiedSms) ? null : ((code || message) ? (message || null) : (rental.messageFreshness === 'verified' ? (rental.message || null) : null)),
        sms: (staleSms || unverifiedSms) ? null : ((code || message) ? (message || null) : (rental.messageFreshness === 'verified' ? (rental.message || null) : null)),
        messageFreshness,
        messageReceivedAt: smsReceivedAt ? smsReceivedAt.toISOString() : null,
        expiresAt: current?.expires_at || null
      });
    } catch (error) {
      console.error('CLINZY SMS RETRIEVAL ERROR:', errorMessage(error));
      next(error);
    }
  }
);

// ======================================================
// CANCEL NUMBER
// POST /v1/rentals/:rentalId/cancel
// Refund only after confirmed supplier refund.
// ======================================================

rentalsRouter.post(
  '/:rentalId/cancel',
  requireAuth,
  async (req, res, next) => {
    try {
      const uid = req.user!.uid;
      const rentalRef = db.collection('rentals').doc(req.params.rentalId);
      const rentalDoc = await rentalRef.get();

      if (!rentalDoc.exists || rentalDoc.data()?.userId !== uid) {
        return res.status(404).json({
          error: 'RENTAL_NOT_FOUND'
        });
      }

      const rental = rentalDoc.data()!;

      if (
        rental.provider !== 'sociosms' ||
        !rental.providerRentalId
      ) {
        return res.status(400).json({
          error: 'CANCELLATION_NOT_SUPPORTED'
        });
      }

      if (rental.status === 'refunded') {
        return res.json({
          success: true,
          refunded: true,
          message: 'This number has already been refunded.'
        });
      }

      // Never ask SocioSMS to cancel a rental after a code is known.
      if (
        ['received', 'completed'].includes(String(rental.status || '').toLowerCase()) ||
        rental.messageFreshness === 'verified' ||
        Boolean(rental.code || rental.message)
      ) {
        return res.status(409).json({
          success: false,
          refunded: false,
          status: 'received',
          error: 'CODE_ALREADY_RECEIVED',
          message: 'A verification message has already arrived. This rental cannot be cancelled or refunded.'
        });
      }

      let result: any;
      try {
        result = await cancelSocioRental(String(rental.providerRentalId));
      } catch (cancelError) {
        const details = getSocioErrorDetails(cancelError);
        const providerCode = String(details?.response?.error?.code || '').toLowerCase();
        if (Number(details?.status) === 409 && providerCode === 'code_received') {
          // Supplier's 409 is definitive proof that a code exists. Retrieve
          // it immediately and preserve it as verified if SocioSMS returns it.
          let recovered: any = null;
          try {
            recovered = await getSocioRental(String(rental.providerRentalId));
          } catch (recoveryError) {
            console.error('CLINZY SOCIOSMS CODE RECOVERY FAILED:', errorMessage(recoveryError));
          }
          const recoveredCode = recovered ? getCode(recovered) : null;
          const recoveredMessage = recovered ? getMessage(recovered) : null;
          const recoveredStatus = recovered ? getStatus(recovered) : 'received';
          const hasRecoveredSms = Boolean(recoveredCode || recoveredMessage);
          await rentalRef.update({
            status: 'received',
            ...(hasRecoveredSms ? {
              code: recoveredCode || null,
              message: recoveredMessage || null,
              messageFreshness: 'verified',
              messageReceivedAt: getSmsReceivedAt(recovered) || null,
              messageFreshnessCheckedAt: FieldValue.serverTimestamp()
            } : {}),
            providerLastSupplierStatus: recoveredStatus,
            providerLastCheckAt: FieldValue.serverTimestamp(),
            providerLastCheckError: null,
            updatedAt: FieldValue.serverTimestamp()
          });
          return res.status(409).json({
            success: false,
            refunded: false,
            status: 'received',
            error: 'CODE_ALREADY_RECEIVED',
            codeRecovered: hasRecoveredSms,
            message: hasRecoveredSms
              ? 'SocioSMS confirmed that a code arrived. The message has been saved to your rental.'
              : 'SocioSMS confirmed that a code arrived. Cancellation was stopped; refresh the inbox to retrieve the message.'
          });
        }
        throw cancelError;
      }

      const current = getRentalObject(result);

      const queued =
        result?.queued === true ||
        current?.queued === true ||
        String(result?.status || current?.status || '').toLowerCase() === 'cancelling';

      if (queued) {
        await rentalRef.update({
          status: 'cancelling',
          updatedAt: FieldValue.serverTimestamp()
        });

        return res.status(202).json({
          success: true,
          refunded: false,
          status: 'cancelling',
          message: 'Cancellation is queued by SocioSMS. Your wallet will be credited after the supplier confirms the refund.'
        });
      }

      const refundedNgn = Number(
        result?.refunded_ngn ??
        current?.refunded_ngn ??
        0
      );

      const refundConfirmed =
        Number.isFinite(refundedNgn) &&
        refundedNgn > 0;

      if (!refundConfirmed) {
        const providerStatus = String(
          current?.status || result?.status || 'pending'
        ).toLowerCase();

        await rentalRef.update({
          status: providerStatus,
          updatedAt: FieldValue.serverTimestamp()
        });

        return res.status(409).json({
          success: false,
          refunded: false,
          status: providerStatus,
          message: 'SocioSMS has not confirmed an actual refund. Your wallet has not been credited.'
        });
      }

      const amountKobo = Number(rental.amountKobo);

      if (!Number.isFinite(amountKobo) || amountKobo <= 0) {
        return res.status(500).json({
          error: 'INVALID_REFUND_AMOUNT'
        });
      }

      const walletRef = db.collection('wallets').doc(uid);
      const orderId = String(rental.orderId || rentalRef.id);

      const refundRef = db.collection('wallet_transactions')
        .doc(`${orderId}_refund`);

      const orderRef = db.collection('rental_orders').doc(orderId);

      const refund = await db.runTransaction(async transaction => {
        const latestRental = await transaction.get(rentalRef);
        const existingRefund = await transaction.get(refundRef);
        const walletDoc = await transaction.get(walletRef);
        const orderDoc = await transaction.get(orderRef);

        if (!latestRental.exists) {
          return { refunded: false };
        }

        if (
          existingRefund.exists ||
          latestRental.data()?.status === 'refunded'
        ) {
          return {
            refunded: true,
            alreadyRefunded: true
          };
        }

        const balance = Number(walletDoc.data()?.balanceKobo ?? 0);

        if (!Number.isFinite(balance) || balance < 0) {
          throw new Error('INVALID_WALLET_BALANCE');
        }

        transaction.set(walletRef, {
          balanceKobo: balance + amountKobo,
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });

        transaction.create(refundRef, {
          userId: uid,
          type: 'otp_refund',
          provider: 'sociosms',
          amountKobo,
          providerRefundNgn: refundedNgn,
          status: 'completed',
          orderId,
          rentalId: rentalRef.id,
          createdAt: FieldValue.serverTimestamp()
        });

        transaction.update(rentalRef, {
          status: 'refunded',
          refundedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });

        if (orderDoc.exists) {
          transaction.update(orderRef, {
            status: 'refunded',
            refundedAt: FieldValue.serverTimestamp()
          });
        }

        return {
          refunded: true,
          alreadyRefunded: false
        };
      });

      return res.json({
        success: true,
        refunded: refund.refunded,
        alreadyRefunded: refund.alreadyRefunded || false,
        refundedNaira: amountKobo / 100,
        providerRefundNaira: refundedNgn,
        provider: 'SocioSMS'
      });
    } catch (error) {
      console.error('CLINZY CANCEL ERROR:', errorMessage(error));
      next(error);
    }
  }
);

// ======================================================
// FINISH NUMBER
// POST /v1/rentals/:rentalId/finish
// Finishing a number does not refund the customer.
// ======================================================

rentalsRouter.post(
  '/:rentalId/finish',
  requireAuth,
  async (req, res, next) => {
    try {
      const uid = req.user!.uid;
      const rentalRef = db.collection('rentals').doc(req.params.rentalId);
      const rentalDoc = await rentalRef.get();

      if (!rentalDoc.exists || rentalDoc.data()?.userId !== uid) {
        return res.status(404).json({
          error: 'RENTAL_NOT_FOUND'
        });
      }

      const rental = rentalDoc.data()!;

      if (
        rental.provider !== 'sociosms' ||
        !rental.providerRentalId
      ) {
        return res.status(400).json({
          error: 'FINISH_NOT_SUPPORTED'
        });
      }

      const result = await finishSocioRental(
        String(rental.providerRentalId)
      );

      const current = getRentalObject(result);
      const status = String(
        current?.status || result?.status || 'completed'
      ).toLowerCase();

      await rentalRef.update({
        status,
        finishedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.json({
        success: true,
        provider: 'SocioSMS',
        status,
        refunded: false,
        message: 'Number finished. Finishing does not refund your wallet.'
      });
    } catch (error) {
      console.error('CLINZY FINISH ERROR:', errorMessage(error));
      next(error);
    }
  }
);
