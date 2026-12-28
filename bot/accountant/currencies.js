'use strict';

// ISO 4217 currencies in circulation (checked 2026-12-26). Fund, precious-metal,
// accounting-unit and test codes are left out. ANG became XCG in 2025 and BGN
// became EUR in 2026.
const CURRENCY_CODES = Object.freeze(
  (
    'AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD ' +
    'CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS ' +
    'GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW ' +
    'KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR ' +
    'MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR ' +
    'SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX ' +
    'USD UYU UZS VED VES VND VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW ZWG'
  ).split(' '),
);
const known = new Set(CURRENCY_CODES);

/** The upper-case code, '' when unset, or null when it is not a currency. */
function normalizeCurrency(value) {
  const code = String(value ?? '').trim().toUpperCase();
  if (!code) return '';
  return known.has(code) ? code : null;
}

module.exports = { CURRENCY_CODES, normalizeCurrency };
