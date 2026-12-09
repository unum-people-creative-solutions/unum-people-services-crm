import { z } from "zod";
import { leadSchema } from "@/lib/validations";
import type { AcaoDaColuna, EtapaFunil, MeusAcessos } from "@/services/api";
import { lerDemo, gravarDemo } from "./armazenamento";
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

function criarLead(dados: DadosDaDemo, corpo: Record<string, unknown>): RespostaDaDemo {
  const invalido = validarLead(corpo, false);
  if (invalido) return invalido;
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
  atividade?: Record<string, unknown>;
  venda?: { valor?: number; data?: string };
}

function moverLead(dados: DadosDaDemo, id: string, corpo: CorpoDoMovimento): RespostaDaDemo {
  const lead = dados.leads.find((item) => item.id === id);
  if (!lead) return falha(404, { error: "lead_nao_encontrado" });
  if (!corpo.status) return ok({ message: "Lead updated successfully" });

  const etapa = dados.funil.etapas.find((e) => e.id === corpo.status);
  if (!etapa) return falha(400, { error: "status_invalido" });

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
        criada_por: "demo",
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

  const doHistorico = caminho.match(/^\/leads\/([^/]+)\/interacoes$/);
  if (doHistorico && metodo === "get") {
    return ok({ itens: dados.interacoes[decodeURIComponent(doHistorico[1])] ?? [], cursor: "" });
  }
  const dasAtividades = caminho.match(/^\/leads\/([^/]+)\/atividades$/);
  if (dasAtividades && metodo === "get") {
    return ok({ itens: dados.atividades[decodeURIComponent(dasAtividades[1])] ?? [] });
  }

  return null;
}
