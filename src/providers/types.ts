// BEREAL SMS BALANCE TEST
providerTestRouter.get(
  '/berealsms',
  requireAuth,
  requireAdmin,
  async (_req, res, next) => {
    try {
      const balance = await getBeRealBalance();

      res.json({
        ok: true,
        provider: 'BeReal SMS',
        balance
      });
    } catch (error) {
      console.error('CLINZY BEREAL BALANCE ERROR:', error);
      next(error);
    }
  }
);

// BEREAL SMS SERVERS TEST
providerTestRouter.get(
  '/berealsms/servers',
  requireAuth,
  requireAdmin,
  async (_req, res, next) => {
    try {
      const servers = await getBeRealServers();

      res.json({
        ok: true,
        provider: 'BeReal SMS',
        servers
      });
    } catch (error) {
      next(error);
    }
  }
);

// BEREAL SMS COUNTRIES TEST
providerTestRouter.get(
  '/berealsms/countries',
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    try {
      const server = String(req.query.server || 'b');
      const countries = await getBeRealCountries(server);

      res.json({
        ok: true,
        provider: 'BeReal SMS',
        server,
        countries
      });
    } catch (error) {
      next(error);
    }
  }
);

// BEREAL SMS SERVICES AND PRICES TEST
providerTestRouter.get(
  '/berealsms/services',
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    try {
      const server = String(req.query.server || 'b');
      const country = String(req.query.country || '');

      if (!country) {
        res.status(400).json({
          error: 'COUNTRY_REQUIRED'
        });
        return;
      }

      const services = await getBeRealServices(
        server,
        country
      );

      res.json({
        ok: true,
        provider: 'BeReal SMS',
        server,
        country,
        services
      });
    } catch (error) {
      next(error);
    }
  }
);
