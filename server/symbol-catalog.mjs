export const INDEX_SYMBOLS = ['INDEX:KOSPI', 'INDEX:KOSDAQ', 'INDEX:SP500', 'INDEX:NASDAQ', 'FX:USDKRW'];

export function stockSymbol(code, market) {
  if (market === 'KR' && /^[0-9][0-9A-Z]{5}$/.test(code)) return `KR:${code}`;
  if (market === 'US' && /^[A-Z][A-Z0-9.-]{0,9}$/.test(code)) return `US:${code}`;
  return null;
}
