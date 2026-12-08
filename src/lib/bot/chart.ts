/**
 * chart.ts — Escala do eixo Y dos gráficos de ticks (Mercado e Acumulador).
 *
 * Regra única: o domínio inclui SEMPRE todos os valores passados — preço
 * atual, min/max da série e, no Acumulador, as barreiras da faixa — com
 * uma folga curta. Assim o preço nunca fica fora da escala, a linha nunca
 * mergulha abaixo do rótulo mínimo e não sobra espaço vazio excessivo
 * acima da linha. É matemática pura: sem rede, sem estado, testável.
 */

/**
 * Domínio [min, max] do eixo Y a partir dos valores que têm de caber no
 * frame. Folga de 8% da amplitude (mínimo 1 pip) em cada lado; série
 * parada (amplitude zero) abre ±1 pip à volta do preço.
 */
export function chartYDomain(values: number[], pip: number): [number, number] {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return [0, 1];
  const lo = Math.min(...finite);
  const hi = Math.max(...finite);
  const step = Math.pow(10, -Math.max(0, pip));
  if (hi - lo < 1e-12) return [lo - step, hi + step];
  const pad = Math.max((hi - lo) * 0.08, step);
  return [lo - pad, hi + pad];
}
