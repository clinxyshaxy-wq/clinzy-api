
import { Router } from 'express';
import { requireAuth } from '../middleware/auth';

export const countriesRouter = Router();

const countries = [
  { iso2: 'NG', name: 'Nigeria', callingCode: '+234', flag: '🇳🇬' },
  { iso2: 'US', name: 'United States', callingCode: '+1', flag: '🇺🇸' },
  { iso2: 'GB', name: 'United Kingdom', callingCode: '+44', flag: '🇬🇧' },
  { iso2: 'CA', name: 'Canada', callingCode: '+1', flag: '🇨🇦' },
  { iso2: 'DE', name: 'Germany', callingCode: '+49', flag: '🇩🇪' },
  { iso2: 'IN', name: 'India', callingCode: '+91', flag: '🇮🇳' },
  { iso2: 'FR', name: 'France', callingCode: '+33', flag: '🇫🇷' },
  { iso2: 'AU', name: 'Australia', callingCode: '+61', flag: '🇦🇺' },
  { iso2: 'ZA', name: 'South Africa', callingCode: '+27', flag: '🇿🇦' },
  { iso2: 'GH', name: 'Ghana', callingCode: '+233', flag: '🇬🇭' },
  { iso2: 'KE', name: 'Kenya', callingCode: '+254', flag: '🇰🇪' },
  { iso2: 'AE', name: 'United Arab Emirates', callingCode: '+971', flag: '🇦🇪' }
].map(country => ({
  ...country,
  availabilityStatus: 'not_connected'
}));

countriesRouter.get('/', requireAuth, (_req, res) => {
  res.json({
    success: true,
    provider: 'clinzy',
    countries
  });
});
