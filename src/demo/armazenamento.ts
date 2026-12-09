import { criarDadosDeExemplo, VERSAO_DA_DEMO } from "./exemplo";
import type { DadosDaDemo } from "./tipos";

// Porta 2: uma chave só, para a gravação nunca ficar pela metade.
export const CHAVE_DA_DEMO = "unum_crm_demo:v1";

export const VALIDADE_EM_MS = 7 * 24 * 60 * 60 * 1000;
// O último acesso só é regravado quando passa disto: cada gravação avisa as outras abas.
const RENOVAR_APOS_MS = 60 * 60 * 1000;

// Sem localStorage (ou com a gravação recusada) a demo segue com os dados na memória da aba.
let naMemoria: DadosDaDemo | null = null;
let semArmazenamento = false;
const ouvintes = new Set<() => void>();

export function armazenamentoIndisponivel(): boolean {
  return semArmazenamento;
}

export function observarArmazenamento(ouvinte: () => void): () => void {
  ouvintes.add(ouvinte);
  return () => ouvintes.delete(ouvinte);
}

function marcarIndisponivel(valor: boolean) {
  if (semArmazenamento === valor) return;
  semArmazenamento = valor;
  ouvintes.forEach((ouvinte) => ouvinte());
}

export function esquecerMemoriaDaDemo(): void {
  naMemoria = null;
  semArmazenamento = false;
}

function legivel(dados: unknown): dados is DadosDaDemo {
  if (typeof dados !== "object" || dados === null) return false;
  const candidato = dados as Partial<DadosDaDemo>;
  return candidato.versao === VERSAO_DA_DEMO && Array.isArray(candidato.leads);
}

export function gravarDemo(dados: DadosDaDemo, agora: Date = new Date()): void {
  dados.ultimo_acesso = agora.toISOString();
  try {
    window.localStorage.setItem(CHAVE_DA_DEMO, JSON.stringify(dados));
    naMemoria = null;
    marcarIndisponivel(false);
  } catch {
    naMemoria = dados;
    marcarIndisponivel(true);
  }
}

function lerGravado(): DadosDaDemo | null {
  if (naMemoria) return naMemoria;
  try {
    const bruto = window.localStorage.getItem(CHAVE_DA_DEMO);
    if (!bruto) return null;
    const dados: unknown = JSON.parse(bruto);
    return legivel(dados) ? dados : null;
  } catch {
    // ilegível, ou localStorage inacessível: cai nos dados de exemplo
    return null;
  }
}

// Lê os dados do visitante; sem eles (ilegíveis, de outra versão ou parados há mais de 7 dias),
// abre com os de exemplo e já os guarda.
export function lerDemo(agora: Date = new Date()): DadosDaDemo {
  const dados = lerGravado();
  if (dados) {
    const parado = agora.getTime() - Date.parse(dados.ultimo_acesso);
    if (!(parado > VALIDADE_EM_MS)) {
      if (!(parado < RENOVAR_APOS_MS)) gravarDemo(dados, agora);
      return dados;
    }
  }
  return recomecarDemo(agora);
}

// Troca os dados do visitante pelos de exemplo.
export function recomecarDemo(agora: Date = new Date()): DadosDaDemo {
  const exemplo = criarDadosDeExemplo(agora);
  naMemoria = null;
  gravarDemo(exemplo, agora);
  return exemplo;
}
