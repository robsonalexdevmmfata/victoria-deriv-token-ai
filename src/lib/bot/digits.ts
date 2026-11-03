/** Last digit of a quote as Deriv displays it (respecting pip_size decimals). */
export function lastDigit(quote: number, pipSize: number): number {
  const s = quote.toFixed(Math.max(0, Math.round(pipSize)));
  return Number(s[s.length - 1]);
}

/** Percentage frequency (0–100) of each last digit 0..9. */
export function digitFrequency(digits: number[]): number[] {
  const counts = new Array(10).fill(0) as number[];
  digits.forEach((d) => {
    if (d >= 0 && d <= 9) counts[d] = (counts[d] ?? 0) + 1;
  });
  const total = digits.length || 1;
  return counts.map((c) => (c / total) * 100);
}
