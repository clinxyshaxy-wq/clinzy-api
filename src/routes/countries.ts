
import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import countries from 'i18n-iso-countries';
import en from 'i18n-iso-countries/langs/en.json';

countries.registerLocale(en);

export const countriesRouter = Router();

const callingCodes: Record<string, string> = {
  NG: '+234',
  US: '+1',
  GB: '+44',
  CA: '+1',
  DE: '+49',
  IN: '+91',
  FR: '+33',
  AU: '+61',
  ZA: '+27',
  GH: '+233',
  KE: '+254',
  AE: '+971',
  CN: '+86',
  JP: '+81',
  BR: '+55',
  MX: '+52',
  IT: '+39',
  ES: '+34',
  NL: '+31',
  BE: '+32',
  CH: '+41',
  SE: '+46',
  NO: '+47',
  DK: '+45',
  FI: '+358',
  IE: '+353',
  PT: '+351',
  PL: '+48',
  TR: '+90',
  EG: '+20',
  SA: '+966',
  SG: '+65',
  MY: '+60',
  ID: '+62',
  PH: '+63',
  TH: '+66',
  VN: '+84',
  PK: '+92',
  BD: '+880',
  NZ: '+64',
  RU: '+7',
  UA: '+380',
  AR: '+54',
  CO: '+57',
  CL: '+56',
  PE: '+51',
  IL: '+972',
  KR: '+82'
};

const countryList = Object.entries(
  countries.getNames('en', { select: 'official' })
)
  .map(([iso2, name]) => ({
    iso2,
    name,
    callingCode: callingCodes[iso2] ?? null,
    flag: iso2
      .toUpperCase()
      .replace(/[A-Z]/g, letter =>
        String.fromCodePoint(
          letter.charCodeAt(0) + 127397
        )
      ),
    availabilityStatus: 'not_connected'
  }))
  .sort((a, b) => a.name.localeCompare(b.name));

countriesRouter.get('/', requireAuth, (_req, res) => {
  res.json({
    success: true,
    provider: 'clinzy',
    totalCountries: countryList.length,
    countries: countryList
  });
});
