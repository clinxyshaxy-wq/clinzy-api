return res.json({
  success: true,
  provider: 'SMSPool',
  productId,
  days,
  quoteId,
  expiresAt: quoteId
    ? new Date(quoteExpiresAtMs).toISOString()
    : null,
  quoteExpiresInSeconds: quoteId ? 300 : null,
  stock: {
    count: stockCount,
    price: providerPriceUsd
  },
  pricing: {
    providerPriceUsd,
    exchangeRate: rate,
    markupPercent: MARKUP_PERCENT,
    customerPriceKobo,
    customerPriceNaira: customerPriceKobo / 100,
    currency: 'NGN'
  }
});
