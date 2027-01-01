
import { Router } from 'express';
import { timingSafeEqual } from 'crypto';
import { FieldValue, FieldPath } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { getSocioRental } from '../providers/sociosms';
import { runSupplierBalanceChecks } from './supplier-management';

export const refundCheckerRouter = Router();

const BATCH_SIZE = 100;
const CURSOR_REF = db.collection('system_jobs')
  .doc('sociosms_refund_checker');

function tokenMatches(
  supplied: string | undefined,
  expected: string
): boolean {
  if (!supplied) return false;

  const a = Buffer.from(supplied, 'utf8');
  const b = Buffer.from(expected, 'utf8');

  return a.length === b.length && timingSafeEqual(a, b);
}

function getRentalObject(result: any): any {
  return result?.rental ||
    result?.data?.rental ||
    result?.data?.data?.rental ||
    result?.data ||
    result?.result?.rental ||
    result?.result ||
    result ||
    {};
}

function hasConfirmedRefund(result: any): boolean {
  const rental = getRentalObject(result);

  const status = String(
    rental?.status || result?.status || ''
  ).toLowerCase();

  const refundedNgn = Number(
    rental?.refunded_ngn ??
    result?.refunded_ngn ??
    0
  );

  return (
    rental?.refunded === true ||
    result?.refunded === true ||
    Boolean(rental?.refunded_at || result?.refunded_at) ||
    (Number.isFinite(refundedNgn) && refundedNgn > 0) ||
    status === 'expired_refunded'
  );
}

refundCheckerRouter.post('/refund-check', async (req, res) => {
  const expectedToken = process.env.SOCIOSMS_REFUND_CHECK_TOKEN;

  if (!expectedToken) {
    return res.status(503).json({
      error: 'REFUND_CHECK_NOT_CONFIGURED'
    });
  }

  if (
    !tokenMatches(
      req.header('x-clinzy-refund-token'),
      expectedToken
    )
  ) {
    return res.status(401).json({
      error: 'INVALID_REFUND_CHECK_TOKEN'
    });
  }

  let checked = 0;
  let credited = 0;
  let alreadyCredited = 0;
  let errors = 0;
  let supplierBalanceResults: any[] = [];
  try {
    supplierBalanceResults = await runSupplierBalanceChecks();
  } catch (supplierError) {
    console.error('SUPPLIER BALANCE SCHEDULED CHECK FAILED:', supplierError);
  }

  try {
    // Read the previous batch position.
    const cursorDoc = await CURSOR_REF.get();

    const lastRentalId = cursorDoc.exists
      ? cursorDoc.data()?.lastRentalId || null
      : null;

    // Get the next batch after the saved position.
    let query = db.collection('rentals')
      .where('provider', '==', 'sociosms')
      .orderBy(FieldPath.documentId());

    let snapshot = lastRentalId
      ? await query.startAfter(lastRentalId)
          .limit(BATCH_SIZE)
          .get()
      : await query.limit(BATCH_SIZE).get();

    // If we reached the end, start again from the beginning.
    if (snapshot.empty && lastRentalId) {
      snapshot = await query.limit(BATCH_SIZE).get();
    }

    if (snapshot.empty) {
      await CURSOR_REF.set({
        lastRentalId: null,
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });

      return res.json({
        success: true,
        checked,
        credited,
        alreadyCredited,
        errors,
        batchSize: BATCH_SIZE,
        message: 'No SocioSMS rentals found.',
        supplierBalances: supplierBalanceResults
      });
    }

    for (const doc of snapshot.docs) {
      const rental = doc.data();

      if (
        !rental.providerRentalId ||
        !rental.userId ||
        rental.status === 'refunded' ||
        rental.refundedAt
      ) {
        continue;
      }

      checked += 1;

      try {
        const supplierResult = await getSocioRental(
          String(rental.providerRentalId)
        );

        if (!hasConfirmedRefund(supplierResult)) {
          continue;
        }

        const uid = String(rental.userId);
        const orderId = String(rental.orderId || doc.id);

        const rentalRef = db.collection('rentals').doc(doc.id);
        const walletRef = db.collection('wallets').doc(uid);
        const orderRef = db.collection('rental_orders').doc(orderId);

        const refundRef = db.collection('wallet_transactions')
          .doc(`${orderId}_refund`);

        const outcome = await db.runTransaction(
          async transaction => {
            const latestRental = await transaction.get(rentalRef);
            const existingRefund = await transaction.get(refundRef);
            const walletDoc = await transaction.get(walletRef);
            const orderDoc = await transaction.get(orderRef);

            if (!latestRental.exists) {
              return 'missing';
            }

            if (
              existingRefund.exists ||
              latestRental.data()?.status === 'refunded' ||
              latestRental.data()?.refundedAt
            ) {
              return 'already';
            }

            const amountKobo = Number(
              latestRental.data()?.amountKobo
            );

            const balance = Number(
              walletDoc.data()?.balanceKobo ?? 0
            );

            if (
              !Number.isSafeInteger(amountKobo) ||
              amountKobo <= 0
            ) {
              throw new Error('INVALID_REFUND_AMOUNT');
            }

            if (
              !Number.isSafeInteger(balance) ||
              balance < 0
            ) {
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
              status: 'completed',
              orderId,
              rentalId: doc.id,
              source: 'supplier_confirmed_refund_check',
              createdAt: FieldValue.serverTimestamp()
            });

            transaction.update(rentalRef, {
              status: 'refunded',
              refundedAt: FieldValue.serverTimestamp(),
              refundSource: 'sociosms'
            });

            if (orderDoc.exists) {
              transaction.update(orderRef, {
                status: 'refunded',
                refundedAt: FieldValue.serverTimestamp()
              });
            }

            return 'credited';
          }
        );

        if (outcome === 'credited') {
          credited += 1;
        }

        if (outcome === 'already') {
          alreadyCredited += 1;
        }

      } catch (error) {
        errors += 1;

        console.error(
          'SOCIOSMS REFUND CHECK ERROR:',
          doc.id,
          error
        );
      }
    }

    // Save the last document so the next run continues here.
    const lastDoc = snapshot.docs[snapshot.docs.length - 1];

    await CURSOR_REF.set({
      lastRentalId: lastDoc.id,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.json({
      success: true,
      checked,
      credited,
      alreadyCredited,
      errors,
      batchSize: BATCH_SIZE,
      lastRentalId: lastDoc.id,
      supplierBalances: supplierBalanceResults
    });

  } catch (error) {
    console.error(
      'SOCIOSMS REFUND CHECK FAILED:',
      error
    );

    return res.status(500).json({
      error: 'REFUND_CHECK_FAILED'
    });
  }
});
