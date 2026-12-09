// Identidade da jornada da demo (plano crm-demonstracao-jornada, door 1): as mesmas chaves, o mesmo
// formato e o mesmo prazo de `src/lp/analytics/identidade.ts` da vitrine (lp-builder), para o painel
// ver a vitrine e a demo como a mesma pessoa. Só roda com a flag ligada e sem GPC.

export const CHAVE_VISITANTE = "unum_visitante:v1";
export const CHAVE_VISITA = "unum_visita";

// Prazo fixo desde a criação, sem renovar a cada visita: é o que a política da vitrine diz.
const PRAZO_MS = 90 * 24 * 60 * 60 * 1000;

export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type Identidade = { visitante: string; visita: string };

// Inválido, vencido ou com data no futuro vira "sem visitante".
function visitanteValido(bruto: string | null, agora: number): string | null {
  if (bruto == null) return null;
  try {
    const lido: unknown = JSON.parse(bruto);
    if (lido == null || typeof lido !== "object") return null;
    const { id, criado_em } = lido as { id?: unknown; criado_em?: unknown };
    if (typeof id !== "string" || !UUID_V4.test(id)) return null;
    if (typeof criado_em !== "number" || !Number.isFinite(criado_em)) return null;
    const idade = agora - criado_em;
    return idade >= 0 && idade < PRAZO_MS ? id : null;
  } catch {
    return null;
  }
}

// Os dois ids do link, só quando os dois são UUID v4: um par com um id inválido vale como "sem ids".
export function idsDoLink(busca: string): Identidade | null {
  const params = new URLSearchParams(busca);
  const visitante = params.get("visitante");
  const visita = params.get("visita");
  if (visitante == null || visita == null) return null;
  return UUID_V4.test(visitante) && UUID_V4.test(visita) ? { visitante, visita } : null;
}

// Grava os ids do link, ou usa os que já existem, ou cria. Storage que lança vira `null`: sem
// identidade a jornada não envia nada.
export function obterIdentidade(busca: string, agora: number = Date.now()): Identidade | null {
  try {
    const doLink = idsDoLink(busca);
    if (doLink) {
      localStorage.setItem(CHAVE_VISITANTE, JSON.stringify({ id: doLink.visitante, criado_em: agora }));
      sessionStorage.setItem(CHAVE_VISITA, doLink.visita);
      return doLink;
    }
    // As duas leituras antes de qualquer gravação: storage que lança não cria nada.
    let visitante = visitanteValido(localStorage.getItem(CHAVE_VISITANTE), agora);
    let visita = sessionStorage.getItem(CHAVE_VISITA);
    if (visitante == null) {
      visitante = crypto.randomUUID();
      localStorage.setItem(CHAVE_VISITANTE, JSON.stringify({ id: visitante, criado_em: agora }));
    }
    if (visita == null || !UUID_V4.test(visita)) {
      visita = crypto.randomUUID();
      sessionStorage.setItem(CHAVE_VISITA, visita);
    }
    return { visitante, visita };
  } catch {
    return null;
  }
}

// Global Privacy Control: com o sinal ligado, nada da jornada é registrado.
export function gpcLigado(): boolean {
  try {
    return (navigator as Navigator & { globalPrivacyControl?: unknown }).globalPrivacyControl === true;
  } catch {
    return false;
  }
}
