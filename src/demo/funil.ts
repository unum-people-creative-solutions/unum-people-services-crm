import { chaveDaOrigem, validarLista, validarNovaOrigem } from "@/lib/origens";
import type { EtapaFunil } from "@/services/api";
import { gravarDemo } from "./armazenamento";
import type { DadosDaDemo, LeadDaDemo } from "./tipos";

// As regras que a API aplica ao funil, às origens e à busca de cliente (spec crm-demonstracao, S3),
// com os mesmos corpos e códigos de erro. Devolvem `{ status, data }` como as demais rotas da demo.

interface Resposta {
  status: number;
  data: unknown;
}

const ok = (data: unknown): Resposta => ({ status: 200, data });
const falha = (status: number, data: Record<string, unknown>): Resposta => ({ status, data });

const MAX_ETAPAS = 10;
const MAX_NOME_DA_ETAPA = 30;
const MAX_RESULTADOS_DA_BUSCA = 10;
const MIN_LETRAS_DA_BUSCA = 2;

interface EtapaDoPedido {
  id?: string;
  nome: string;
  acao?: string;
  exigencia?: string;
}

const ALFABETO = "ABCDEFGHJKMNPQRSTVWXYZ0123456789";
function novoIdDeEtapa(usados: Set<string>): string {
  for (;;) {
    const id = `E${Array.from({ length: 10 }, () => ALFABETO[Math.floor(Math.random() * ALFABETO.length)]).join("")}`;
    if (!usados.has(id)) return id;
  }
}

function lerEtapas(corpo: Record<string, unknown>): EtapaDoPedido[] | null {
  if (!Array.isArray(corpo.etapas)) return null;
  const etapas: EtapaDoPedido[] = [];
  for (const bruta of corpo.etapas) {
    if (typeof bruta !== "object" || bruta === null || typeof (bruta as Record<string, unknown>).nome !== "string") return null;
    const item = bruta as Record<string, unknown>;
    etapas.push({
      nome: item.nome as string,
      ...(typeof item.id === "string" && item.id !== "" ? { id: item.id } : {}),
      ...(typeof item.acao === "string" ? { acao: item.acao } : {}),
      ...(typeof item.exigencia === "string" ? { exigencia: item.exigencia } : {}),
    });
  }
  return etapas;
}

const invalido = (motivo: string) => falha(400, { error: "funil_invalido", motivo });

export function salvarFunil(dados: DadosDaDemo, corpo: Record<string, unknown>): Resposta {
  if (corpo.versao !== dados.funil.versao) return falha(409, { error: "funil_mudou" });
  const pedidas = lerEtapas(corpo);
  if (!pedidas) return invalido("etapas_invalidas");

  if (pedidas.length > MAX_ETAPAS) return invalido("limite_de_etapas");
  const vistos = new Set<string>();
  for (const etapa of pedidas) {
    const nome = etapa.nome.trim();
    if (nome === "" || Array.from(nome).length > MAX_NOME_DA_ETAPA) return invalido("nome_invalido");
    const chave = chaveDaOrigem(nome);
    if (vistos.has(chave)) return invalido("nome_repetido");
    vistos.add(chave);
  }

  const atuais = new Map(dados.funil.etapas.map((etapa) => [etapa.id, etapa]));
  const idsPedidos = new Set<string>();
  for (const etapa of pedidas) {
    if (etapa.id !== undefined && (!atuais.has(etapa.id) || idsPedidos.has(etapa.id))) return invalido("etapa_desconhecida");
    if (etapa.id !== undefined) idsPedidos.add(etapa.id);
  }
  if (dados.funil.etapas.some((etapa) => !etapa.removivel && !idsPedidos.has(etapa.id))) return invalido("etapa_obrigatoria");

  const removidas = dados.funil.etapas.filter((etapa) => !idsPedidos.has(etapa.id));
  const comLeads = removidas.filter((etapa) => dados.leads.some((lead) => lead.status === etapa.id));
  if (comLeads.length > 0) return falha(409, { error: "etapa_com_leads", etapas: comLeads.map((etapa) => etapa.id) });

  const usados = new Set(dados.funil.etapas.map((etapa) => etapa.id));
  const etapas: EtapaFunil[] = pedidas.map((pedida) => {
    const nome = pedida.nome.trim();
    const base: EtapaFunil = pedida.id
      ? { ...(atuais.get(pedida.id) as EtapaFunil) }
      : { id: novoIdDeEtapa(usados), nome, papel: "comum", removivel: true, movivel: true };
    usados.add(base.id);
    base.nome = nome;
    if (pedida.acao !== undefined) {
      base.acao = pedida.acao as EtapaFunil["acao"];
      if (pedida.acao !== "nenhuma" && pedida.exigencia !== undefined) base.exigencia = pedida.exigencia as EtapaFunil["exigencia"];
      else delete base.exigencia;
    }
    return base;
  });

  dados.funil = { versao: dados.funil.versao + 1, etapas };
  gravarDemo(dados);
  return ok(dados.funil);
}

export function salvarOrigens(dados: DadosDaDemo, corpo: Record<string, unknown>): Resposta {
  if (corpo.versao !== dados.origens.versao) return falha(409, { error: "origens_mudou" });
  const recusa = (motivo: string) => falha(400, { error: "origens_invalidas", motivo });
  if (!Array.isArray(corpo.itens) || corpo.itens.some((item) => typeof item !== "string")) return recusa("vazia");

  const itens = corpo.itens as string[];
  const lista = validarLista(itens);
  if (lista) return recusa(lista);
  const aceitas: string[] = [];
  for (const item of itens) {
    const resultado = validarNovaOrigem(item, aceitas);
    if (!resultado.ok) return recusa(resultado.motivo);
    aceitas.push(resultado.nome);
  }

  dados.origens = { versao: dados.origens.versao + 1, itens: aceitas };
  gravarDemo(dados);
  return ok(dados.origens);
}

const normalizar = chaveDaOrigem;
const SO_TELEFONE = /^[\d\s()+-]+$/;

// GET /leads/search?q=: nome ou e-mail sem acento e sem maiúscula, ou os dígitos do telefone.
export function buscarClientes(dados: DadosDaDemo, consulta: string): LeadDaDemo[] {
  const termo = normalizar(consulta);
  if (Array.from(termo).length < MIN_LETRAS_DA_BUSCA) return [];
  const digitos = SO_TELEFONE.test(termo) ? termo.replace(/\D/g, "") : "";

  return dados.leads
    .filter(
      (lead) =>
        normalizar(lead.nome).includes(termo) ||
        normalizar(lead.email).includes(termo) ||
        (digitos.length >= MIN_LETRAS_DA_BUSCA && lead.telefone.replace(/\D/g, "").includes(digitos)),
    )
    .sort((a, b) => normalizar(a.nome).localeCompare(normalizar(b.nome), "pt-BR"))
    .slice(0, MAX_RESULTADOS_DA_BUSCA);
}
