import { z } from "zod";
import { leadSchema } from "@/lib/validations";
import type { AcaoDaColuna, Atividade, EtapaFunil, Interacao, MeusAcessos, TipoDeAtividade, TipoDeInteracao } from "@/services/api";
import { lerDemo, gravarDemo } from "./armazenamento";
import { AUTOR_DA_DEMO } from "./exemplo";
import { buscarClientes, salvarFunil, salvarOrigens } from "./funil";
import type { DadosDaDemo, LeadDaDemo } from "./tipos";

// As rotas da API que a demo responde, com os mesmos corpos e códigos (spec crm-demonstracao,
// TECH-DESIGN §1). Rota sem resposta local não existe aqui: o adaptador a recusa.

export interface RespostaDaDemo {
  status: number;
  data: unknown;
}

const ok = (data: unknown, status = 200): RespostaDaDemo => ({ status, data });
const falha = (status: number, data: Record<string, unknown>): RespostaDaDemo => ({ status, data });

const PERMISSOES_DO_CRM = [
  "crm.lead.ver",
  "crm.lead.criar",
  "crm.lead.editar",
  "crm.lead.excluir",
  "crm.integracoes.gerir",
  "crm.funil.editar",
];

// D13: todas as flags do CRM ligadas, menos o Google Agenda.
const FLAGS_DA_DEMO: Record<string, boolean> = {
  "crm-adiar": true,
  "crm-agendamento": true,
  "crm-atividades": true,
  "crm-funil-editavel": true,
  "crm-interacoes": true,
  "crm-google-agenda": false,
};

function novoId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `demo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const MINUTO = 60 * 1000;
const HORA = 60 * MINUTO;
const PRAZO_MAXIMO = 365 * 24 * HORA;

// Instante como a API devolve: RFC3339 em UTC, sem fração de segundo.
const instante = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function lerInstante(valor: unknown): number | null {
  if (typeof valor !== "string" || !RFC3339.test(valor)) return null;
  const ms = Date.parse(valor);
  return Number.isNaN(ms) ? null : ms;
}

const leadNaoEncontrado = () => falha(404, { error: "lead_nao_encontrado" });

// Venda é um dia de calendário gravado à meia-noite UTC (SaleDay da API).
function diaDeVenda(texto: string | undefined): string {
  const dia = typeof texto === "string" ? texto.match(/^(\d{4}-\d{2}-\d{2})/) : null;
  if (dia) return `${dia[1]}T00:00:00Z`;
  const hoje = new Date();
  const dois = (n: number) => String(n).padStart(2, "0");
  return `${hoje.getFullYear()}-${dois(hoje.getMonth() + 1)}-${dois(hoje.getDate())}T00:00:00Z`;
}

// A mesma regra do formulário de lead do CRM com login, com a origem opcional.
const esquemaDoLead = leadSchema.extend({ origem: z.string().optional() });

function validarLead(corpo: Record<string, unknown>, parcial: boolean): RespostaDaDemo | null {
  const esquema = parcial ? esquemaDoLead.partial() : esquemaDoLead;
  const analise = esquema.safeParse(corpo);
  if (analise.success) return null;
  const campo = String(analise.error.issues[0]?.path[0] ?? "lead");
  return falha(400, { error: "lead_invalido", campo });
}

function acaoDaEtapa(etapa: EtapaFunil): { acao: AcaoDaColuna; obrigatoria: boolean } {
  const acao = etapa.acao ?? (etapa.id === "AGENDADO" ? "consulta" : etapa.id === "GANHO" ? "venda" : "nenhuma");
  if (acao === "nenhuma") return { acao, obrigatoria: false };
  const exigencia = etapa.exigencia ?? (etapa.id === "GANHO" ? "obrigatoria" : "opcional");
  return { acao, obrigatoria: exigencia === "obrigatoria" };
}

const maisRecentesPrimeiro = (a: LeadDaDemo, b: LeadDaDemo) => b.created_at.localeCompare(a.created_at);

function listarPorEtapa(dados: DadosDaDemo, params: URLSearchParams): LeadDaDemo[] {
  const status = params.get("status") ?? "";
  const inicio = params.get("start_date");
  const fim = params.get("end_date");
  const noIntervalo = (instante: string) =>
    (!inicio || instante >= new Date(inicio).toISOString()) && (!fim || instante <= new Date(fim).toISOString());

  const etapa = dados.funil.etapas.find((e) => e.id === status);
  return dados.leads
    .filter((lead) => lead.status === status)
    .filter((lead) => {
      if (etapa?.papel === "ganho") return lead.sales.length === 0 || lead.sales.some((venda) => noIntervalo(venda.data));
      if (etapa?.papel === "perdido") return noIntervalo(lead.updated_at);
      return true;
    })
    .sort(maisRecentesPrimeiro);
}

function vendasDoMes(dados: DadosDaDemo, mes: string): RespostaDaDemo {
  if (!/^\d{4}-\d{2}$/.test(mes)) return falha(400, { error: "invalid month, expected YYYY-MM" });
  const vendas = dados.leads.flatMap((lead) =>
    lead.sales
      .filter((venda) => venda.data.slice(0, 7) === mes)
      .map((venda) => ({
        lead_id: lead.id,
        nome: lead.nome,
        email: lead.email,
        telefone: lead.telefone,
        cpf: lead.cpf,
        data_nascimento: lead.data_nascimento,
        origem: lead.origem,
        status: lead.status,
        sale_id: venda.id,
        valor: venda.valor,
        data: venda.data,
      })),
  );
  return ok(vendas);
}

const LIMITE_DE_LEADS = 200;
const MENSAGEM_DO_LIMITE = "A demonstração aceita até 200 leads. Use Recomeçar demonstração para limpar.";

function criarLead(dados: DadosDaDemo, corpo: Record<string, unknown>): RespostaDaDemo {
  const invalido = validarLead(corpo, false);
  if (invalido) return invalido;
  if (dados.leads.length >= LIMITE_DE_LEADS) {
    return falha(422, { error: "demo_cheia", mensagem: MENSAGEM_DO_LIMITE });
  }
  const agora = new Date().toISOString();
  const texto = (campo: string) => (typeof corpo[campo] === "string" ? (corpo[campo] as string) : "");
  const lead: LeadDaDemo = {
    id: novoId(),
    tenant_id: dados.empresa.id,
    nome: texto("nome"),
    email: texto("email"),
    telefone: texto("telefone"),
    cpf: texto("cpf"),
    data_nascimento: texto("data_nascimento"),
    origem: texto("origem"),
    anotacoes: texto("anotacoes"),
    status: "NOVO",
    source: "MANUAL",
    sync_ads: false,
    created_at: agora,
    updated_at: agora,
    sales: [],
  };
  dados.leads.push(lead);
  gravarDemo(dados);
  return ok(lead, 201);
}

function alterarLead(dados: DadosDaDemo, id: string, corpo: Record<string, unknown>): RespostaDaDemo {
  const lead = dados.leads.find((item) => item.id === id);
  if (!lead) return falha(404, { error: "lead_nao_encontrado" });
  const invalido = validarLead(corpo, true);
  if (invalido) return invalido;
  for (const campo of ["nome", "email", "telefone", "cpf", "data_nascimento", "origem", "anotacoes"] as const) {
    if (typeof corpo[campo] === "string") lead[campo] = corpo[campo] as string;
  }
  lead.updated_at = new Date().toISOString();
  gravarDemo(dados);
  return ok({ message: "Lead updated successfully" });
}

interface CorpoDoMovimento {
  status?: string;
  valor_venda?: number;
  data_venda?: string;
  status_origem?: string;
  agendado_em?: string;
  atividade?: Record<string, unknown>;
  venda?: { valor?: number; data?: string };
}

function moverLead(dados: DadosDaDemo, id: string, corpo: CorpoDoMovimento): RespostaDaDemo {
  const lead = dados.leads.find((item) => item.id === id);
  if (!lead) return falha(404, { error: "lead_nao_encontrado" });
  if (!corpo.status) return ok({ message: "Lead updated successfully" });

  const etapa = dados.funil.etapas.find((e) => e.id === corpo.status);
  if (!etapa) return falha(400, { error: "status_invalido" });

  // Agendar (ValidarAgendamento da API): horário truncado ao minuto, depois de agora e até 365 dias.
  if (corpo.agendado_em !== undefined) {
    const horario = lerInstante(corpo.agendado_em);
    if (corpo.status !== "AGENDADO" || horario === null) return falha(400, { error: "agendado_em_invalido" });
    const noMinuto = Math.floor(horario / MINUTO) * MINUTO;
    const agora = Date.now();
    if (noMinuto <= agora || noMinuto > agora + PRAZO_MAXIMO) return falha(400, { error: "agendado_em_fora_do_prazo" });
    lead.agendado_em = instante(noMinuto);
  }

  const { acao, obrigatoria } = acaoDaEtapa(etapa);
  if (obrigatoria) {
    const cumpre = acao === "venda" ? Boolean(corpo.venda && Number(corpo.venda.valor) > 0) : Boolean(corpo.atividade);
    if (!cumpre) return falha(409, { error: "acao_obrigatoria" });
    if (corpo.status_origem && corpo.status_origem !== lead.status) return falha(409, { error: "origem_mudou" });
    if (acao === "venda" && corpo.venda) {
      lead.sales.push({ id: novoId(), valor: Number(corpo.venda.valor), data: diaDeVenda(corpo.venda.data) });
    } else if (corpo.atividade) {
      const atividade = corpo.atividade as Record<string, unknown>;
      const lista = dados.atividades[lead.id] ?? [];
      lista.push({
        id: novoId(),
        tipo: atividade.tipo as never,
        descricao: String(atividade.descricao ?? ""),
        vence_em: String(atividade.vence_em ?? new Date().toISOString()),
        ...(typeof atividade.duracao_min === "number" ? { duracao_min: atividade.duracao_min } : {}),
        ...(typeof atividade.lembrar_antes_min === "number" ? { lembrar_antes_min: atividade.lembrar_antes_min } : {}),
        situacao: "pendente",
        criada_em: new Date().toISOString(),
        criada_por: AUTOR_DA_DEMO.email,
      });
      dados.atividades[lead.id] = lista;
    }
  } else if (etapa.papel === "ganho" && Number(corpo.valor_venda) > 0) {
    lead.sales.push({ id: novoId(), valor: Number(corpo.valor_venda), data: diaDeVenda(corpo.data_venda) });
  }

  lead.status = etapa.id;
  lead.updated_at = new Date().toISOString();
  gravarDemo(dados);
  return ok({ message: "Lead updated successfully" });
}

function apagarLead(dados: DadosDaDemo, id: string): RespostaDaDemo {
  dados.leads = dados.leads.filter((lead) => lead.id !== id);
  delete dados.interacoes[id];
  delete dados.atividades[id];
  gravarDemo(dados);
  return ok({ message: "Lead deleted successfully" });
}

// Histórico da ficha (INT-01 a INT-04). Os itens da demo são todos do autor da demo.
const TIPOS_DE_INTERACAO: TipoDeInteracao[] = ["nota", "ligacao", "whatsapp", "email", "reuniao"];
const LIMITE_DO_TEXTO = 5000;

const interacaoInvalida = (motivo: string) => falha(400, { error: "interacao_invalida", motivo });

function validarOcorrida(valor: unknown): { ms: number } | RespostaDaDemo {
  if (valor === undefined || valor === null) return { ms: Date.now() };
  const ms = lerInstante(valor);
  const limite = new Date();
  limite.setUTCFullYear(limite.getUTCFullYear() - 1);
  if (ms === null || ms > Date.now() || ms < limite.getTime()) return interacaoInvalida("data");
  return { ms };
}

function textoDaInteracao(valor: unknown): string | null {
  const limpo = typeof valor === "string" ? valor.trim() : "";
  return limpo === "" || Array.from(limpo).length > LIMITE_DO_TEXTO ? null : limpo;
}

function listarInteracoes(dados: DadosDaDemo, leadId: string): RespostaDaDemo {
  if (!dados.leads.some((lead) => lead.id === leadId)) return leadNaoEncontrado();
  // Mais recente primeiro; no mesmo instante, o registrado por último fica no topo.
  const itens = [...(dados.interacoes[leadId] ?? [])].reverse().sort((a, b) => b.ocorrida_em.localeCompare(a.ocorrida_em));
  return ok({ itens, cursor: "" });
}

function criarInteracao(dados: DadosDaDemo, leadId: string, corpo: Record<string, unknown>): RespostaDaDemo {
  if (!dados.leads.some((lead) => lead.id === leadId)) return leadNaoEncontrado();
  if (!TIPOS_DE_INTERACAO.includes(corpo.tipo as TipoDeInteracao)) return interacaoInvalida("tipo");
  const texto = textoDaInteracao(corpo.texto);
  if (texto === null) return interacaoInvalida("texto");
  const ocorrida = validarOcorrida(corpo.ocorrida_em);
  if (!("ms" in ocorrida)) return ocorrida;

  const agora = instante(Date.now());
  const item: Interacao = {
    id: novoId(),
    tipo: corpo.tipo as TipoDeInteracao,
    texto,
    ocorrida_em: instante(ocorrida.ms),
    autor_email: AUTOR_DA_DEMO.email,
    autor_nome: AUTOR_DA_DEMO.nome,
    criada_em: agora,
    editada_em: "",
  };
  dados.interacoes[leadId] = [...(dados.interacoes[leadId] ?? []), item];
  gravarDemo(dados);
  return ok(item, 201);
}

function alterarInteracao(dados: DadosDaDemo, leadId: string, id: string, corpo: Record<string, unknown>): RespostaDaDemo {
  if (!dados.leads.some((lead) => lead.id === leadId)) return leadNaoEncontrado();
  const item = (dados.interacoes[leadId] ?? []).find((outro) => outro.id === id);
  if (!item) return falha(404, { error: "interacao_nao_encontrada" });

  if (corpo.tipo !== undefined && !TIPOS_DE_INTERACAO.includes(corpo.tipo as TipoDeInteracao)) return interacaoInvalida("tipo");
  const texto = corpo.texto === undefined ? item.texto : textoDaInteracao(corpo.texto);
  if (texto === null) return interacaoInvalida("texto");
  const ocorrida = corpo.ocorrida_em === undefined ? { ms: Date.parse(item.ocorrida_em) } : validarOcorrida(corpo.ocorrida_em);
  if (!("ms" in ocorrida)) return ocorrida;

  if (corpo.tipo !== undefined) item.tipo = corpo.tipo as TipoDeInteracao;
  item.texto = texto;
  item.ocorrida_em = instante(ocorrida.ms);
  item.editada_em = instante(Date.now());
  gravarDemo(dados);
  return ok(item);
}

function apagarInteracao(dados: DadosDaDemo, leadId: string, id: string): RespostaDaDemo {
  if (!dados.leads.some((lead) => lead.id === leadId)) return leadNaoEncontrado();
  const itens = dados.interacoes[leadId] ?? [];
  if (!itens.some((item) => item.id === id)) return falha(404, { error: "interacao_nao_encontrada" });
  dados.interacoes[leadId] = itens.filter((item) => item.id !== id);
  gravarDemo(dados);
  return ok("", 204);
}

// Atividades do lead (ATV-06) e Adiar (ADI-01).
const TIPOS_DE_ATIVIDADE: TipoDeAtividade[] = ["consulta", "ligar", "whatsapp", "email", "reuniao", "tarefa", "retomar"];
const LEMBRETES_ACEITOS = [0, 15, 60, 1440];
const LIMITE_DA_DESCRICAO = 500;

const atividadeInvalida = (motivo: string) => falha(400, { error: "atividade_invalida", motivo });

function duracaoValida(duracao: number): boolean {
  return Number.isInteger(duracao) && duracao >= 15 && duracao <= 240 && duracao % 5 === 0;
}

interface DadosDaAtividade {
  tipo: TipoDeAtividade;
  descricao: string;
  vence_em: string;
  duracao_min?: number;
  lembrar_antes_min?: number;
}

// Mesma ordem de validação da API: tipo, descrição, data, duração, lembrete. `mantem` é o horário
// que já estava gravado: no mesmo minuto ele não passa pela janela de data.
function validarAtividade(corpo: Record<string, unknown>, mantem?: string): DadosDaAtividade | RespostaDaDemo {
  if (!TIPOS_DE_ATIVIDADE.includes(corpo.tipo as TipoDeAtividade)) return atividadeInvalida("tipo");
  const tipo = corpo.tipo as TipoDeAtividade;
  const descricao = typeof corpo.descricao === "string" ? corpo.descricao.trim() : "";
  if (Array.from(descricao).length > LIMITE_DA_DESCRICAO) return atividadeInvalida("descricao");

  const vence = lerInstante(corpo.vence_em);
  const igualAoGravado = mantem !== undefined && vence !== null && Math.floor(vence / MINUTO) === Math.floor(Date.parse(mantem) / MINUTO);
  const agora = Date.now();
  if (vence === null || (!igualAoGravado && (vence < agora - HORA || vence > agora + PRAZO_MAXIMO))) return atividadeInvalida("data");

  const duracao = corpo.duracao_min;
  if (tipo === "consulta" ? typeof duracao !== "number" || !duracaoValida(duracao) : duracao !== undefined && (typeof duracao !== "number" || !duracaoValida(duracao))) {
    return atividadeInvalida("duracao");
  }
  const lembrete = corpo.lembrar_antes_min;
  if (lembrete !== undefined && (typeof lembrete !== "number" || !LEMBRETES_ACEITOS.includes(lembrete))) return atividadeInvalida("lembrete");

  return {
    tipo,
    descricao,
    vence_em: igualAoGravado && mantem ? mantem : instante(vence),
    ...(typeof duracao === "number" ? { duracao_min: duracao } : {}),
    ...(typeof lembrete === "number" ? { lembrar_antes_min: lembrete } : {}),
  };
}

function criarAtividade(dados: DadosDaDemo, leadId: string, corpo: Record<string, unknown>): RespostaDaDemo {
  if (!dados.leads.some((lead) => lead.id === leadId)) return leadNaoEncontrado();
  const validada = validarAtividade(corpo);
  if (!("tipo" in validada)) return validada;
  const item: Atividade = { id: novoId(), ...validada, situacao: "pendente", criada_em: instante(Date.now()), criada_por: AUTOR_DA_DEMO.email };
  dados.atividades[leadId] = [...(dados.atividades[leadId] ?? []), item];
  gravarDemo(dados);
  return ok(item, 201);
}

function acharAtividade(dados: DadosDaDemo, leadId: string, id: string): Atividade | RespostaDaDemo {
  if (!dados.leads.some((lead) => lead.id === leadId)) return leadNaoEncontrado();
  const item = (dados.atividades[leadId] ?? []).find((outra) => outra.id === id);
  return item ?? falha(404, { error: "atividade_nao_encontrada" });
}

function alterarAtividade(dados: DadosDaDemo, leadId: string, id: string, corpo: Record<string, unknown>): RespostaDaDemo {
  const item = acharAtividade(dados, leadId, id);
  if (!("id" in item)) return item;
  const validada = validarAtividade(corpo, item.vence_em);
  if (!("tipo" in validada)) return validada;
  item.tipo = validada.tipo;
  item.descricao = validada.descricao;
  item.vence_em = validada.vence_em;
  if (validada.duracao_min === undefined) delete item.duracao_min;
  else item.duracao_min = validada.duracao_min;
  if (validada.lembrar_antes_min === undefined) delete item.lembrar_antes_min;
  else item.lembrar_antes_min = validada.lembrar_antes_min;
  gravarDemo(dados);
  return ok(item);
}

function encerrarAtividade(dados: DadosDaDemo, leadId: string, id: string, situacao: "feita" | "cancelada"): RespostaDaDemo {
  const item = acharAtividade(dados, leadId, id);
  if (!("id" in item)) return item;
  if (item.situacao !== "pendente") return falha(409, { error: "atividade_nao_pendente" });
  item.situacao = situacao;
  gravarDemo(dados);
  return ok(item);
}

function adiarLead(dados: DadosDaDemo, leadId: string, corpo: Record<string, unknown>): RespostaDaDemo {
  const lead = dados.leads.find((item) => item.id === leadId);
  if (!lead) return leadNaoEncontrado();
  const papel = dados.funil.etapas.find((etapa) => etapa.id === lead.status)?.papel;
  if (papel === "ganho" || lead.status === "GANHO") return falha(409, { error: "adiar_indisponivel" });

  // ValidarVenceAdiar da API: depois de agora e até 365 dias, sem truncar ao minuto.
  const vence = lerInstante(corpo.vence_em);
  const agora = Date.now();
  if (vence === null || vence <= agora || vence > agora + PRAZO_MAXIMO) return falha(400, { error: "adiar_invalido", motivo: "data" });
  const descricao = typeof corpo.descricao === "string" ? corpo.descricao.trim() : "";
  if (Array.from(descricao).length > LIMITE_DA_DESCRICAO) return falha(400, { error: "adiar_invalido", motivo: "descricao" });

  const lista = dados.atividades[leadId] ?? [];
  for (const antiga of lista) {
    if (antiga.tipo === "retomar" && antiga.situacao === "pendente") antiga.situacao = "cancelada";
  }
  const item: Atividade = {
    id: novoId(),
    tipo: "retomar",
    descricao,
    vence_em: instante(vence),
    lembrar_antes_min: 0,
    situacao: "pendente",
    criada_em: instante(agora),
    criada_por: AUTOR_DA_DEMO.email,
  };
  dados.atividades[leadId] = [...lista, item];
  gravarDemo(dados);
  return ok(item, 201);
}

// Venda manual: sem `sem_mover` o lead vai para a etapa de ganho, como na API.
function registrarVenda(dados: DadosDaDemo, leadId: string, corpo: Record<string, unknown>): RespostaDaDemo {
  const lead = dados.leads.find((item) => item.id === leadId);
  if (!lead) return leadNaoEncontrado();
  const valor = Number(corpo.valor);
  if (!(valor > 0)) return falha(400, { error: "Invalid payload" });
  lead.sales.push({ id: novoId(), valor, data: diaDeVenda(corpo.data as string | undefined) });
  if (corpo.sem_mover !== true) lead.status = dados.funil.etapas.find((etapa) => etapa.papel === "ganho")?.id ?? "GANHO";
  lead.updated_at = new Date().toISOString();
  gravarDemo(dados);
  return ok({ message: "Sale added" }, 201);
}

function acessosDaDemo(dados: DadosDaDemo): MeusAcessos {
  return {
    tenant_id: dados.empresa.id,
    operador: false,
    ferramentas: [
      {
        id: "crm",
        nome: "CRM",
        contratada: true,
        papel: { id: "gestor", nome: "Gestor", sistema: true, implicito: false },
        permissoes: PERMISSOES_DO_CRM,
      },
    ],
  };
}

// Devolve null quando a demo não responde a rota.
export function responderRota(metodo: string, caminho: string, params: URLSearchParams, corpo: unknown): RespostaDaDemo | null {
  const rota = `${metodo.toUpperCase()} ${caminho.replace(/\/+$/, "") || "/"}`;
  const objeto = (typeof corpo === "object" && corpo !== null ? corpo : {}) as Record<string, unknown>;
  const dados = lerDemo();

  // O TenantProvider do operador logado (GlobalAdmin) lê as empresas por /admin/tenants.
  if (rota === "GET /me/tenants" || rota === "GET /admin/tenants") return ok([dados.empresa]);
  if (rota === "GET /me/acessos") return ok(acessosDaDemo(dados));
  if (rota === "GET /me/flags") return ok({ flags: FLAGS_DA_DEMO });
  if (rota === "GET /crm/funil") return ok(dados.funil);
  if (rota === "GET /crm/origens") return ok(dados.origens);
  if (rota === "PUT /crm/funil") return salvarFunil(dados, objeto);
  if (rota === "PUT /crm/origens") return salvarOrigens(dados, objeto);
  if (rota === "GET /leads/search") return ok(buscarClientes(dados, params.get("q") ?? ""));

  if (rota === "GET /leads") {
    return params.get("view") === "sales" ? vendasDoMes(dados, params.get("month") ?? "") : ok(listarPorEtapa(dados, params));
  }
  if (rota === "POST /leads") return criarLead(dados, objeto);

  const doLead = caminho.match(/^\/leads\/([^/]+)$/);
  if (doLead) {
    const id = decodeURIComponent(doLead[1]);
    if (metodo === "patch") return alterarLead(dados, id, objeto);
    if (metodo === "put") return moverLead(dados, id, objeto as CorpoDoMovimento);
    if (metodo === "delete") return apagarLead(dados, id);
  }

  const doHistorico = caminho.match(/^\/leads\/([^/]+)\/interacoes(?:\/([^/]+))?$/);
  if (doHistorico) {
    const leadId = decodeURIComponent(doHistorico[1]);
    const itemId = doHistorico[2] ? decodeURIComponent(doHistorico[2]) : undefined;
    if (!itemId && metodo === "get") return listarInteracoes(dados, leadId);
    if (!itemId && metodo === "post") return criarInteracao(dados, leadId, objeto);
    if (itemId && metodo === "patch") return alterarInteracao(dados, leadId, itemId, objeto);
    if (itemId && metodo === "delete") return apagarInteracao(dados, leadId, itemId);
  }

  const dasAtividades = caminho.match(/^\/leads\/([^/]+)\/atividades(?:\/([^/]+)\/(concluir|cancelar|alterar))?$/);
  if (dasAtividades) {
    const leadId = decodeURIComponent(dasAtividades[1]);
    const itemId = dasAtividades[2] ? decodeURIComponent(dasAtividades[2]) : undefined;
    if (!itemId && metodo === "get") {
      return dados.leads.some((lead) => lead.id === leadId) ? ok({ itens: dados.atividades[leadId] ?? [] }) : leadNaoEncontrado();
    }
    if (!itemId && metodo === "post") return criarAtividade(dados, leadId, objeto);
    if (itemId && metodo === "post") {
      if (dasAtividades[3] === "alterar") return alterarAtividade(dados, leadId, itemId, objeto);
      return encerrarAtividade(dados, leadId, itemId, dasAtividades[3] === "concluir" ? "feita" : "cancelada");
    }
  }

  const doAdiar = caminho.match(/^\/leads\/([^/]+)\/adiar$/);
  if (doAdiar && metodo === "post") return adiarLead(dados, decodeURIComponent(doAdiar[1]), objeto);

  const dasVendas = caminho.match(/^\/leads\/([^/]+)\/sales$/);
  if (dasVendas && metodo === "post") return registrarVenda(dados, decodeURIComponent(dasVendas[1]), objeto);

  return null;
}
