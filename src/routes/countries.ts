
import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import * as countryData from 'i18n-iso-countries';
import en from 'i18n-iso-countries/langs/en.json';
import {
  getCountryCallingCode,
  type CountryCode
} from 'libphonenumber-js';

countryData.registerLocale(en);

export const countriesRouter = Router();

function getFlag(iso2: string): string {
  return iso2
    .toUpperCase()
    .replace(/[A-Z]/g, letter =>
      String.fromCodePoint(letter.charCodeAt(0) + 127397)
    );
}

function getCallingCode(iso2: string): string | null {
  try {
    return `+${getCountryCallingCode(iso2 as CountryCode)}`;
  } catch {
    return null;
  }
}

const countryList = Object.entries(
  countryData.getNames('en', { select: 'official' })
)
  .map(([iso2, name]) => ({
    iso2,
    name,
    flag: getFlag(iso2),
    callingCode: getCallingCode(iso2),
    availabilityStatus: 'not_connected',
    liveStock: 0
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
