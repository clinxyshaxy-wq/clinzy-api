import { Router } from 'express';
import { requireAuth } from '../middleware/auth';

export const boostPricingRouter = Router();

// CLINZY's fixed TikTok Ads assistance fee. This is separate from TikTok media spend.
const TIKTOK_ADS_SERVICE_FEE_NAIRA = 1200;

boostPricingRouter.post('/pricing/tiktok-ads/quote', requireAuth, async (req, res) => {
  const rawBudget = req.body?.budgetNaira;
  const budgetNaira = Number(rawBudget);

  if (rawBudget === undefined || rawBudget === null || rawBudget === '' ||
      !Number.isFinite(budgetNaira) || budgetNaira <= 0 || budgetNaira > 100000000) {
    return res.status(400).json({
      success: false,
      error: 'INVALID_TIKTOK_ADS_BUDGET',
      message: 'Enter an advertising budget greater than ₦0.'
    });
  }

  const normalizedBudget = Math.round(budgetNaira * 100) / 100;
  const totalNaira = Math.round((normalizedBudget + TIKTOK_ADS_SERVICE_FEE_NAIRA) * 100) / 100;

  return res.json({
    success: true,
    quoteType: 'estimate_only',
    currency: 'NGN',
    tiktokBudgetNaira: normalizedBudget,
    clinzyServiceFeeNaira: TIKTOK_ADS_SERVICE_FEE_NAIRA,
    totalNaira,
    paymentBreakdown: {
      paidDirectlyToTikTokNaira: normalizedBudget,
      paidToClinzyThroughFlutterwaveNaira: TIKTOK_ADS_SERVICE_FEE_NAIRA
    },
    checkoutEnabled: false,
    budgetValidation: 'TikTok must confirm the minimum and accepted budget inside the customer\'s own Ads Manager account before payment.',
    message: 'This is a price estimate only. No payment was initialized and no TikTok campaign was created.'
  });
});
