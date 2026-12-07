/**
 * modes.ts — Modos de operação por confiança (Sniper / Conservador / Agressivo).
 *
 * Um modo define a FAIXA de confiança mínima exigida para entrar: o limite
 * aplica-se ao mesmo tempo à confiança da estratégia (filtro estatístico) e
 * à confiança mínima da IA (veredito Groq). Dentro da faixa o utilizador
 * pode afinar o valor exato com o slider; mudar de modo repõe o valor
 * padrão da faixa e trava o slider nos limites do modo.
 *
 * Nenhum modo promete lucro ou taxa de acerto — só filtram mais ou menos.
 */

export type OperationMode = "sniper" | "conservador" | "agressivo";

export interface OperationModeDef {
  id: OperationMode;
  label: string;
  /** Confiança mínima exigida (limite inferior da faixa). */
  min: number;
  /** Confiança máxima do slider neste modo. */
  max: number;
  /** Valor aplicado ao escolher o modo. */
  default: number;
  description: string;
}

export const OPERATION_MODES: Record<OperationMode, OperationModeDef> = {
  sniper: {
    id: "sniper",
    label: "Sniper",
    min: 90,
    max: 95,
    default: 95,
    description:
      "Só entradas com confiança muito alta (90–95%). Poucas operações — o filtro é máximo e a maioria dos sinais fica de fora.",
  },
  conservador: {
    id: "conservador",
    label: "Conservador",
    min: 80,
    max: 85,
    default: 80,
    description:
      "Entradas com confiança alta (80–85%). Equilíbrio entre filtro e frequência de operações.",
  },
  agressivo: {
    id: "agressivo",
    label: "Agressivo",
    min: 70,
    max: 75,
    default: 70,
    description:
      "Aceita sinais com confiança mais baixa (70–75%). Mais operações — e mais entradas fracas. Use com stake pequeno.",
  },
};

export const OPERATION_MODE_IDS = Object.keys(OPERATION_MODES) as OperationMode[];

export const DEFAULT_OPERATION_MODE: OperationMode = "sniper";

/** Trava um valor de confiança dentro da faixa do modo. */
export function clampConfidenceForMode(mode: OperationMode, value: number): number {
  const def = OPERATION_MODES[mode] ?? OPERATION_MODES.conservador;
  if (!Number.isFinite(value)) return def.default;
  return Math.min(def.max, Math.max(def.min, Math.round(value)));
}

export function operationModeLabel(mode: OperationMode): string {
  return OPERATION_MODES[mode]?.label ?? mode;
}
