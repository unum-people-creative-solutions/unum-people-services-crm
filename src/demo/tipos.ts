import type { Atividade, Funil, Interacao, LeadSale, Origens } from "@/services/api";

// Lead como a API devolve em GET /leads (tags json de domain.Lead).
export interface LeadDaDemo {
  id: string;
  tenant_id: string;
  nome: string;
  email: string;
  telefone: string;
  cpf: string;
  data_nascimento: string;
  origem: string;
  anotacoes: string;
  status: string;
  source: string;
  sync_ads: boolean;
  created_at: string;
  updated_at: string;
  sales: LeadSale[];
  agendado_em?: string;
}

export interface EmpresaDaDemo {
  id: string;
  nome_negocio: string;
}

// Porta 2 do plano: a chave `unum_crm_demo:v1` guarda isto, cada entidade no formato da API.
export interface DadosDaDemo {
  versao: number;
  ultimo_acesso: string;
  empresa: EmpresaDaDemo;
  funil: Funil;
  origens: Origens;
  leads: LeadDaDemo[];
  interacoes: Record<string, Interacao[]>;
  atividades: Record<string, Atividade[]>;
}
