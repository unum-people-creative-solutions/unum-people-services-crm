import { criarDadosDeExemplo, VERSAO_DA_DEMO } from "./exemplo";
import type { DadosDaDemo } from "./tipos";

// Porta 2: uma chave só, para a gravação nunca ficar pela metade.
export const CHAVE_DA_DEMO = "unum_crm_demo:v1";

function legivel(dados: unknown): dados is DadosDaDemo {
  if (typeof dados !== "object" || dados === null) return false;
  const candidato = dados as Partial<DadosDaDemo>;
  return candidato.versao === VERSAO_DA_DEMO && Array.isArray(candidato.leads);
}

export function gravarDemo(dados: DadosDaDemo): void {
  window.localStorage.setItem(CHAVE_DA_DEMO, JSON.stringify(dados));
}

// Lê os dados do visitante; sem eles (ou ilegíveis), abre com os de exemplo e já os guarda.
export function lerDemo(agora: Date = new Date()): DadosDaDemo {
  const bruto = window.localStorage.getItem(CHAVE_DA_DEMO);
  if (bruto) {
    try {
      const dados: unknown = JSON.parse(bruto);
      if (legivel(dados)) return dados;
    } catch {
      // cai nos dados de exemplo
    }
  }
  const exemplo = criarDadosDeExemplo(agora);
  gravarDemo(exemplo);
  return exemplo;
}
