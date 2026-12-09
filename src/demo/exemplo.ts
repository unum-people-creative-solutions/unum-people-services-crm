import funilPadrao from "@/services/__fixtures__/get-crm-funil-padrao.json";
import origensPadrao from "@/services/__fixtures__/get-crm-origens-padrao.json";
import type { Funil, Origens } from "@/services/api";
import type { DadosDaDemo, EmpresaDaDemo, LeadDaDemo } from "./tipos";

export const VERSAO_DA_DEMO = 1;

export const EMPRESA_DA_DEMO: EmpresaDaDemo = { id: "demo-empresa", nome_negocio: "Clínica Exemplo" };

const dois = (n: number) => String(n).padStart(2, "0");

// Dia de calendário local como a API guarda a venda: meia-noite UTC (SaleDay).
function diaDeVenda(ano: number, mes: number, dia: number): string {
  return `${ano}-${dois(mes + 1)}-${dois(dia)}T00:00:00Z`;
}

const maisDias = (base: Date, dias: number) => {
  const data = new Date(base);
  data.setDate(data.getDate() + dias);
  return data;
};

// "Hoje" depois de agora: uma hora adiante, ou o fim do dia quando a hora adiante já é amanhã.
function hojeDepoisDeAgora(agora: Date): Date {
  const daqui = new Date(agora.getTime() + 60 * 60 * 1000);
  if (daqui.getDate() === agora.getDate()) return daqui;
  const fim = new Date(agora);
  fim.setHours(23, 59, 0, 0);
  return fim.getTime() > agora.getTime() ? fim : new Date(agora.getTime() + 1000);
}

type Semente = Pick<LeadDaDemo, "nome" | "email" | "telefone" | "origem" | "status"> &
  Partial<Pick<LeadDaDemo, "cpf" | "data_nascimento" | "anotacoes" | "agendado_em">> & {
    diasDeCriacao: number;
    venda?: { valor: number; dia: number };
  };

// Os dados de exemplo (A1): 10 leads, datas relativas ao dia de `agora`.
export function criarDadosDeExemplo(agora: Date = new Date()): DadosDaDemo {
  const ano = agora.getFullYear();
  const mes = agora.getMonth();
  const hoje = agora.getDate();
  const amanha = maisDias(agora, 1);
  amanha.setHours(14, 0, 0, 0);

  const sementes: Semente[] = [
    { nome: "Mariana Costa", email: "mariana.costa@exemplo.com.br", telefone: "(11) 98765-4321", origem: "Instagram", status: "NOVO", diasDeCriacao: 0 },
    { nome: "Rafael Lima", email: "rafael.lima@exemplo.com.br", telefone: "(11) 97654-3210", origem: "WhatsApp", status: "NOVO", diasDeCriacao: 1 },
    { nome: "Beatriz Nogueira", email: "bia.nogueira@exemplo.com.br", telefone: "(21) 98123-4567", origem: "Facebook", status: "NOVO", diasDeCriacao: 2 },
    { nome: "José Almeida", email: "jose.almeida@exemplo.com.br", telefone: "(11) 99988-7766", origem: "Indicação", status: "ATENDIMENTO", diasDeCriacao: 4 },
    { nome: "Camila Ribeiro", email: "camila.ribeiro@exemplo.com.br", telefone: "(31) 99876-5432", origem: "Instagram", status: "ATENDIMENTO", diasDeCriacao: 5 },
    { nome: "Paulo Henrique Souza", email: "paulo.souza@exemplo.com.br", telefone: "(11) 96543-2109", origem: "WhatsApp", status: "AGENDADO", diasDeCriacao: 6, agendado_em: hojeDepoisDeAgora(agora).toISOString() },
    { nome: "Fernanda Duarte", email: "fernanda.duarte@exemplo.com.br", telefone: "(19) 98234-5678", origem: "Indicação", status: "AGENDADO", diasDeCriacao: 7, agendado_em: amanha.toISOString() },
    { nome: "Luciana Martins", email: "luciana.martins@exemplo.com.br", telefone: "(11) 95432-1098", origem: "Indicação", status: "GANHO", diasDeCriacao: 12, venda: { valor: 450, dia: 1 } },
    { nome: "Carlos Eduardo Pires", email: "carlos.pires@exemplo.com.br", telefone: "(41) 99123-4567", origem: "Facebook", status: "GANHO", diasDeCriacao: 15, venda: { valor: 1200, dia: hoje } },
    { nome: "Ana Paula Ferreira", email: "ana.ferreira@exemplo.com.br", telefone: "(11) 94321-0987", origem: "Outro", status: "PERDIDO", diasDeCriacao: 20 },
  ];

  const leads: LeadDaDemo[] = sementes.map((semente, indice) => {
    const criado = maisDias(agora, -semente.diasDeCriacao).toISOString();
    const id = `demo-lead-${dois(indice + 1)}`;
    return {
      id,
      tenant_id: EMPRESA_DA_DEMO.id,
      nome: semente.nome,
      email: semente.email,
      telefone: semente.telefone,
      cpf: semente.cpf ?? "",
      data_nascimento: semente.data_nascimento ?? "",
      origem: semente.origem,
      anotacoes: semente.anotacoes ?? "",
      status: semente.status,
      source: "MANUAL",
      sync_ads: false,
      created_at: criado,
      // Perdido: a data da perda é `updated_at`; fica em agora para o lead cair sempre no mês mostrado.
      updated_at: semente.status === "PERDIDO" ? agora.toISOString() : criado,
      sales: semente.venda
        ? [{ id: `demo-venda-${dois(indice + 1)}`, valor: semente.venda.valor, data: diaDeVenda(ano, mes, semente.venda.dia) }]
        : [],
      ...(semente.agendado_em ? { agendado_em: semente.agendado_em } : {}),
    };
  });

  return {
    versao: VERSAO_DA_DEMO,
    ultimo_acesso: agora.toISOString(),
    empresa: { ...EMPRESA_DA_DEMO },
    funil: JSON.parse(JSON.stringify(funilPadrao)) as Funil,
    origens: JSON.parse(JSON.stringify(origensPadrao)) as Origens,
    leads,
    interacoes: {},
    atividades: {},
  };
}
