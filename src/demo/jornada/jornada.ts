import { gpcLigado, idsDoLink, obterIdentidade, type Identidade } from "./identidade";

// A jornada da demo (plano crm-demonstracao-jornada, S1): a demo envia o que o visitante faz nela
// ao `POST /public/jornada`, no mesmo visitante e na mesma visita da vitrine. O contrato é o do
// lp-builder (`envio.ts`, `useFlag.ts`); nada da API muda.
//
// Os pedidos saem por `fetch` e `sendBeacon`, e nunca pela instância `api` de `services/api.ts`: o
// adaptador local da demo continua sem rede.

export type NomeDoEvento =
  | "crm_demo_aberta"
  | "crm_demo_lead_criado"
  | "crm_demo_card_movido"
  | "crm_demo_ficha_aberta"
  | "crm_demo_venda_registrada"
  | "crm_demo_historico_registrado"
  | "crm_demo_atividade_criada"
  | "crm_demo_agendado"
  | "crm_demo_funil_salvo"
  | "crm_demo_integracao_aberta"
  | "crm_demo_recomecada"
  | "crm_demo_planos";

type Item = { nome: NomeDoEvento; caminho: string; em: number };

const NOME_DA_FLAG = "jornada-do-visitante";
// Em /demo/configuracoes o evento também vai como /demo: a API aceita um caminho só para a demo.
const CAMINHO_DA_DEMO = "/demo";
// A API recusa o lote inteiro com mais de 20 eventos.
const LIMITE_DO_LOTE = 20;
const LIMITE_DA_ESPERA = 50;
// Quanto o link "Conhecer os planos" segura a saída da demo, com a flag ainda sem resposta, para o
// lote com `crm_demo_planos` sair antes. Passado esse tempo o navegador sai e o evento se perde.
export const ESPERA_MAXIMA_DA_SAIDA_MS = 1000;

// nova: ninguém abriu a demo nesta carga · esperando: a flag ainda não respondeu (eventos só em
// memória) · ligada: envia · desligada: não faz nada até a próxima carga.
type Estado = "nova" | "esperando" | "ligada" | "desligada";

let estado: Estado = "nova";
// Há uma demo na tela. Fora dela (as telas do CRM com login, depois de sair de /demo) nada é medido.
let naTela = false;
let geracao = 0;
let identidade: Identidade | null = null;
let fila: Item[] = [];
let espera: Item[] = [];
let tirarOuvintes: (() => void) | null = null;
// Cumprida quando a flag respondeu e o que esperou já foi tratado (enviado ou descartado).
let respostaDaFlag: Promise<void> | null = null;

function baseDaApi(): string {
  return process.env.NEXT_PUBLIC_API_GATEWAY_URL?.replace(/\/+$/, "") ?? "";
}

function aparelho(): "celular" | "computador" {
  try {
    return typeof window.matchMedia === "function" && window.matchMedia("(max-width: 63.99em)").matches ? "celular" : "computador";
  } catch {
    return "computador";
  }
}

// Falha de envio é descartada em silêncio: a medição nunca atrapalha a demo nem mostra erro, e
// não tenta de novo.
function transmitir(eventos: Item[]): void {
  try {
    const base = baseDaApi();
    if (!base || identidade === null) return;
    const url = `${base}/public/jornada`;
    // `origem` fixa: a API mantém a origem de campanha quando a visita veio da vitrine.
    const corpo = JSON.stringify({ v: 1, ...identidade, aparelho: aparelho(), origem: "direto", eventos });
    // text/plain mantém a requisição simples: sem preflight de CORS.
    if (typeof navigator.sendBeacon === "function") {
      try {
        if (navigator.sendBeacon(url, new Blob([corpo], { type: "text/plain;charset=UTF-8" }))) return;
      } catch {
        // segue para o fetch com keepalive
      }
    }
    void fetch(url, { method: "POST", body: corpo, keepalive: true, headers: { "Content-Type": "text/plain;charset=UTF-8" } }).catch(() => {});
  } catch {
    // descartado em silêncio
  }
}

// Envia o que há na fila, em lotes de no máximo 20 e na ordem em que os eventos aconteceram.
function enviar(): void {
  if (estado !== "ligada") return;
  while (fila.length > 0) transmitir(fila.splice(0, LIMITE_DO_LOTE));
}

function registrar(item: Item): void {
  fila.push(item);
  if (fila.length >= LIMITE_DO_LOTE) enviar();
}

function aoMudarVisibilidade(): void {
  if (document.visibilityState === "hidden") enviar();
}

function instalarOuvintes(): void {
  if (tirarOuvintes) return;
  document.addEventListener("visibilitychange", aoMudarVisibilidade);
  window.addEventListener("pagehide", enviar);
  tirarOuvintes = () => {
    document.removeEventListener("visibilitychange", aoMudarVisibilidade);
    window.removeEventListener("pagehide", enviar);
  };
}

function removerOuvintes(): void {
  tirarOuvintes?.();
  tirarOuvintes = null;
}

function desligar(): void {
  estado = "desligada";
  fila = [];
  espera = [];
}

// Os ids do link passam para as chaves e saem da barra; o resto do endereço fica como está.
function tirarOsIdsDoEndereco(): void {
  try {
    const endereco = new URL(window.location.href);
    if (!endereco.searchParams.has("visitante") && !endereco.searchParams.has("visita")) return;
    endereco.searchParams.delete("visitante");
    endereco.searchParams.delete("visita");
    window.history.replaceState(window.history.state, "", `${endereco.pathname}${endereco.search}${endereco.hash}`);
  } catch {
    // o endereço fica como está
  }
}

function flagLigada(dados: unknown): boolean {
  if (typeof dados !== "object" || dados === null) return false;
  const flags = (dados as { flags?: unknown }).flags;
  if (typeof flags !== "object" || flags === null) return false;
  return (flags as Record<string, unknown>)[NOME_DA_FLAG] === true;
}

async function lerAFlag(base: string): Promise<boolean> {
  try {
    const resposta = await fetch(`${base}/public/flags`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    if (!resposta.ok) return false;
    return flagLigada(await resposta.json());
  } catch {
    return false;
  }
}

async function comecar(): Promise<void> {
  const base = baseDaApi();
  if (!base || gpcLigado()) {
    estado = "desligada";
    return;
  }
  const desta = geracao;
  estado = "esperando";
  // Nada de storage nem de rede para os eventos até a flag responder: ficam só em memória.
  emitir("crm_demo_aberta");
  const ligada = await lerAFlag(base);
  if (desta !== geracao) return;

  const doLink = idsDoLink(window.location.search) !== null;
  const achada = ligada ? obterIdentidade(window.location.search) : null;
  if (!achada) {
    desligar();
    return;
  }
  identidade = achada;
  if (doLink) tirarOsIdsDoEndereco();
  estado = "ligada";
  const itens = espera;
  espera = [];
  for (const item of itens) registrar(item);
  enviar();
}

// Chamada pelos pontos onde o visitante faz um gesto medido. Fora da demo, ou com a jornada
// desligada, não faz nada; nunca lança.
export function emitir(nome: NomeDoEvento): void {
  try {
    if (!naTela) return;
    const item: Item = { nome, caminho: CAMINHO_DA_DEMO, em: Date.now() };
    if (estado === "esperando") {
      if (espera.length < LIMITE_DA_ESPERA) espera.push(item);
    } else if (estado === "ligada") {
      registrar(item);
    }
  } catch {
    // a medição nunca atrapalha o gesto
  }
}

// O "Recomeçar" e a gravação vinda de outra aba do navegador remontam as telas da demo. O que elas
// desenham de novo (a aba de integração que volta à Google Ads) não é uma aba que o visitante abriu.
// A marca vale do pedido de remontagem até o efeito do DemoProvider, que roda depois dos efeitos das
// telas remontadas.
let remontandoAsTelas = false;

export function marcarRemontagemDasTelas(remontando: boolean): void {
  remontandoAsTelas = remontando;
}

// O visitante passou a ter uma aba de integração aberta em Configurações: a aba que chega aberta ao
// entrar na página e a aba para a qual ele troca. Clicar na que já está aberta não passa por aqui.
export function emitirIntegracaoAberta(): void {
  if (!remontandoAsTelas) emitir("crm_demo_integracao_aberta");
}

// O gesto que deixa a demo (o link "Conhecer os planos"): o lote sai dentro do clique, antes de o
// navegador navegar. Com a flag ainda sem resposta não há para onde enviar: devolve a espera que o
// link segura antes de sair (a flag responder ou `ESPERA_MAXIMA_DA_SAIDA_MS`, o que vier antes).
// Sem nada a esperar devolve `null` e o link sai na hora.
export function emitirEEnviar(nome: NomeDoEvento): Promise<void> | null {
  emitir(nome);
  try {
    if (estado === "esperando" && naTela && respostaDaFlag) {
      const resposta = respostaDaFlag.catch(() => undefined);
      return Promise.race([resposta, new Promise<void>((cumprir) => setTimeout(cumprir, ESPERA_MAXIMA_DA_SAIDA_MS))]);
    }
    enviar();
  } catch {
    // descartado em silêncio
  }
  return null;
}

// A demo entrou na tela. Devolve o que a tira: a jornada é por carga da página (a flag é lida e
// `crm_demo_aberta` sai uma vez), e a montagem repetida (StrictMode, voltar à demo) só liga de novo.
export function iniciarJornada(): () => void {
  naTela = true;
  instalarOuvintes();
  if (estado === "nova") respostaDaFlag = comecar();
  return () => {
    naTela = false;
    removerOuvintes();
    try {
      enviar();
    } catch {
      // descartado em silêncio
    }
  };
}

export function reiniciarJornadaParaTeste(): void {
  geracao += 1;
  remontandoAsTelas = false;
  removerOuvintes();
  estado = "nova";
  naTela = false;
  identidade = null;
  respostaDaFlag = null;
  fila = [];
  espera = [];
}
