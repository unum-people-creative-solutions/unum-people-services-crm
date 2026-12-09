"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useForm, Controller, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Clock, X, Trash2 } from "lucide-react";
import { leadSchema } from "@/lib/validations";
import { formatarAgendamento, paraUTC, partesEmBrasilia } from "@/lib/agendamento";
import {
  LEMBRETES_DE_ATIVIDADE,
  TIPOS_DE_ATIVIDADE,
  ordenarPorVencimento,
  rotuloDaAtividade,
  textoDaDuracao,
  textoDaSituacao,
  textoDoLembrete,
} from "@/lib/atividades";
import { ModalDeConflito, conflitosNoHorario } from "@/components/ModalDeConflito";
import { Input } from "@/components/ui/Input";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { CPFInput } from "@/components/ui/CPFInput";
import { StatusAdsDaVenda } from "@/components/StatusAdsDaVenda";
import { useEmDemo } from "@/demo/DemoContext";
import { emitir } from "@/demo/jornada";
import { TEXTO_GOOGLE_AGENDA_DA_DEMO } from "@/demo/planos";
import { CampoOrigem } from "@/components/CampoOrigem";
import type { EstadoDasOrigens } from "@/hooks/useOrigens";
import { useFlag } from "@/hooks/useFlag";
import {
  AtividadeService,
  InteracaoService,
  LeadService,
  GoogleAgendaService,
  MENSAGEM_SEM_PERMISSAO,
  mensagemDeErro,
  type Atividade,
  type Interacao,
  type LeadSale,
  type PapelEtapa,
  type TipoDeAtividade,
  type TipoDeInteracao,
} from "@/services/api";

// Gaveta da ficha (INT-12 a INT-14). O horário digitado usa o mesmo -03:00
// de paraUTC: é Brasília, não o fuso do aparelho.

const TIPOS: { valor: TipoDeInteracao; rotulo: string }[] = [
  { valor: "nota", rotulo: "Nota" },
  { valor: "ligacao", rotulo: "Ligação" },
  { valor: "whatsapp", rotulo: "WhatsApp" },
  { valor: "email", rotulo: "E-mail" },
  { valor: "reuniao", rotulo: "Reunião" },
];

const ROTULO: Record<string, string> = Object.fromEntries(TIPOS.map((tipo) => [tipo.valor, tipo.rotulo]));

// A ficha com histórico não tem o campo de anotações na conta com login; sob /demo tem (AC S1.8 da demo).
const esquemaDados = leadSchema.omit({ anotacoes: true });
type Dados = z.infer<typeof leadSchema>;

const MSG_TIPO = "Escolha um tipo: Nota, Ligação, WhatsApp, E-mail ou Reunião.";
const MSG_TEXTO = "Escreva um texto com até 5.000 caracteres.";
const MSG_DATA = "A data tem de ser de até 1 ano atrás, e não pode ser no futuro.";
const MSG_AUTOR = "Só quem registrou pode editar ou apagar.";
const MSG_LEAD = "Este lead não foi encontrado.";
const MSG_ACAO = "Não foi possível concluir. Tente de novo.";
const MSG_LISTA = "Não foi possível carregar o histórico.";
const MSG_PARCIAL = "Informe a data e a hora, ou deixe as duas em branco.";
const MSG_DADOS = "Não foi possível salvar os dados do lead.";

function mensagemDaInteracao(err: unknown, aoListar: boolean): string {
  const response = (err as { response?: { status?: number; data?: { error?: string; motivo?: string; permissao?: unknown } } } | null)?.response;
  const data = response?.data;
  if (response?.status === 403 && typeof data?.permissao === "string" && data.permissao.length > 0) {
    return MENSAGEM_SEM_PERMISSAO;
  }
  if (data?.error === "interacao_invalida") {
    if (data.motivo === "tipo") return MSG_TIPO;
    if (data.motivo === "texto") return MSG_TEXTO;
    if (data.motivo === "data") return MSG_DATA;
  }
  if (data?.error === "nao_e_o_autor") return MSG_AUTOR;
  if (data?.error === "lead_nao_encontrado") return MSG_LEAD;
  return aoListar ? MSG_LISTA : MSG_ACAO;
}

function formatarOcorrida(iso: string): string {
  if (Number.isNaN(Date.parse(iso))) return iso;
  const { data, hora } = partesEmBrasilia(iso);
  const [ano, mes, dia] = data.split("-");
  return `${dia}/${mes}/${ano} às ${hora}`;
}

function porRecencia(itens: Interacao[]): Interacao[] {
  return itens.toSorted((a, b) => Date.parse(b.ocorrida_em) - Date.parse(a.ocorrida_em));
}

function ocorridaDigitada(data: string, hora: string): string | "incompleta" | undefined {
  if (!data && !hora) return undefined;
  if (!data || !hora) return "incompleta";
  return paraUTC(data, hora);
}

export interface FichaLead {
  id: string;
  nome: string;
  email?: string;
  telefone: string;
  cpf?: string;
  data_nascimento?: string;
  origem?: string;
  anotacoes?: string;
  source?: string;
  status?: string;
  sales?: LeadSale[];
}

export interface FichaDoLeadProps {
  lead: FichaLead;
  tenantId: string;
  emailDaSessao: string;
  podeEditar: boolean;
  podeExcluir: boolean;
  origens: EstadoDasOrigens;
  atividadesLigadas?: boolean;
  papel?: PapelEtapa;
  onAdiar?: () => void;
  abaInicial?: "dados" | "historico" | "atividades" | "vendas";
  pedidoConsulta?: number;
  tipoInicial?: TipoDeAtividade;
  onAtividadeMudou?: () => void;
  onConcluirMovimento?: (corpo: { tipo: string; descricao: string; vence_em: string; duracao_min?: number; lembrar_antes_min?: number }) => Promise<void>;
  acaoDoMovimento?: string;
  onFechar: () => void;
  onSalvo: () => void;
  onExcluir: () => void;
  onRegistrarVenda: () => void;
}

export function FichaDoLead({
  lead,
  tenantId,
  emailDaSessao,
  podeEditar,
  podeExcluir,
  origens,
  atividadesLigadas = false,
  papel,
  onAdiar,
  abaInicial = "dados",
  pedidoConsulta = 0,
  tipoInicial,
  onAtividadeMudou,
  onConcluirMovimento,
  acaoDoMovimento,
  onFechar,
  onSalvo,
  onExcluir,
  onRegistrarVenda,
}: FichaDoLeadProps) {
  const base = useId();
  const idTitulo = `${base}-titulo`;
  const idAbaDados = `${base}-aba-dados`;
  const idAbaHistorico = `${base}-aba-historico`;
  const idAbaAtividades = `${base}-aba-atividades`;
  const idAbaVendas = `${base}-aba-vendas`;
  const idPainelDados = `${base}-painel-dados`;
  const idPainelHistorico = `${base}-painel-historico`;
  const idPainelAtividades = `${base}-painel-atividades`;
  const idPainelVendas = `${base}-painel-vendas`;
  const abasDaFlag = new Set(["atividades", "vendas"]);
  const abaDePartida = atividadesLigadas && abasDaFlag.has(abaInicial)
    ? abaInicial
    : abaInicial === "historico" ? "historico" : "dados";
  const [aba, setAba] = useState<"dados" | "historico" | "atividades" | "vendas">(abaDePartida);

  const adiarFlag = useFlag("crm-adiar");
  const atividadesFlag = useFlag("crm-atividades");
  const googleAgendaFlag = useFlag("crm-google-agenda");
  const agendamentoFlag = useFlag("crm-agendamento");
  const agendaLigada = googleAgendaFlag && agendamentoFlag;
  const adiarLigado = adiarFlag && atividadesFlag;
  const mostrarAdiar = adiarLigado && podeEditar && papel !== "ganho" && !!onAdiar;
  const [agendaConectada, setAgendaConectada] = useState(false);
  const [duracaoPadrao, setDuracaoPadrao] = useState(50);

  useEffect(() => {
    if (!agendaLigada) {
      setAgendaConectada(false);
      return;
    }
    let vivo = true;
    GoogleAgendaService.situacao(tenantId)
      .then((situacao) => {
        if (!vivo) return;
        if (!situacao.conectada) {
          setAgendaConectada(false);
          return;
        }
        setAgendaConectada(situacao.situacao === "ativa");
        if (situacao.duracao_padrao_min > 0) setDuracaoPadrao(situacao.duracao_padrao_min);
      })
      .catch(() => {
        if (vivo) setAgendaConectada(false);
      });
    return () => {
      vivo = false;
    };
  }, [agendaLigada, tenantId]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 text-gray-900" onClick={onFechar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        onClick={(evento) => evento.stopPropagation()}
        onKeyDown={(evento) => {
          if (evento.key === "Escape") onFechar();
        }}
        className="flex h-full w-full max-w-full flex-col bg-white shadow-xl md:max-w-md"
      >
        <div className="flex shrink-0 items-center justify-between border-b px-6 py-4">
          <h2 id={idTitulo} className="text-lg font-bold">Ficha do lead</h2>
          <div className="flex items-center gap-2">
            {mostrarAdiar && (
              <button
                type="button"
                onClick={() => onAdiar?.()}
                className="rounded-full p-2 text-amber-600 hover:bg-amber-50"
                aria-label="Adiar"
              >
                <Clock size={20} aria-hidden="true" />
              </button>
            )}
            {podeExcluir && (
              <button
                type="button"
                onClick={onExcluir}
                className="rounded-full p-2 text-red-500 hover:bg-red-50"
                aria-label="Excluir lead"
              >
                <Trash2 size={20} aria-hidden="true" />
              </button>
            )}
            <button type="button" onClick={onFechar} aria-label="Fechar" className="p-2 text-gray-500 hover:text-gray-800">
              <X size={20} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div role="tablist" aria-label="Ficha" className="flex shrink-0 gap-4 border-b px-6">
          <button
            type="button"
            role="tab"
            id={idAbaDados}
            aria-selected={aba === "dados"}
            aria-controls={idPainelDados}
            onClick={() => setAba("dados")}
            className={`py-3 text-sm font-bold ${aba === "dados" ? "border-b-2 border-brand-blue text-brand-blue" : "text-gray-500"}`}
          >
            Dados
          </button>
          <button
            type="button"
            role="tab"
            id={idAbaHistorico}
            aria-selected={aba === "historico"}
            aria-controls={idPainelHistorico}
            onClick={() => setAba("historico")}
            className={`py-3 text-sm font-bold ${aba === "historico" ? "border-b-2 border-brand-blue text-brand-blue" : "text-gray-500"}`}
          >
            Histórico
          </button>
          {atividadesLigadas && (
            <>
              <button type="button" role="tab" id={idAbaAtividades} aria-selected={aba === "atividades"} aria-controls={idPainelAtividades} onClick={() => setAba("atividades")} className={`py-3 text-sm font-bold ${aba === "atividades" ? "border-b-2 border-brand-blue text-brand-blue" : "text-gray-500"}`}>Atividades</button>
              <button type="button" role="tab" id={idAbaVendas} aria-selected={aba === "vendas"} aria-controls={idPainelVendas} onClick={() => setAba("vendas")} className={`py-3 text-sm font-bold ${aba === "vendas" ? "border-b-2 border-brand-blue text-brand-blue" : "text-gray-500"}`}>Vendas</button>
            </>
          )}
        </div>

        <AbaDados
          id={idPainelDados}
          rotuloId={idAbaDados}
          oculta={aba !== "dados"}
          lead={lead}
          tenantId={tenantId}
          podeEditar={podeEditar}
          origens={origens}
          onSalvo={onSalvo}
          onFechar={onFechar}
          onRegistrarVenda={onRegistrarVenda}
          mostrarVendas={!atividadesLigadas}
        />
        <AbaHistorico
          id={idPainelHistorico}
          rotuloId={idAbaHistorico}
          ativa={aba === "historico"}
          leadId={lead.id}
          tenantId={tenantId}
          emailDaSessao={emailDaSessao}
          podeEditar={podeEditar}
        />
        {atividadesLigadas && (
          <>
            <AbaAtividades
              id={idPainelAtividades}
              rotuloId={idAbaAtividades}
              ativa={aba === "atividades"}
              leadId={lead.id}
              tenantId={tenantId}
              podeEditar={podeEditar}
              pedidoConsulta={pedidoConsulta}
              tipoInicial={tipoInicial}
              acaoDoMovimento={acaoDoMovimento}
              agendaLigada={agendaLigada}
              agendaConectada={agendaConectada}
              duracaoPadrao={duracaoPadrao}
              onConcluirMovimento={onConcluirMovimento}
              onAgendaIndisponivel={() => setAgendaConectada(false)}
              onMudou={onAtividadeMudou}
            />
            <AbaVendas
              id={idPainelVendas}
              rotuloId={idAbaVendas}
              ativa={aba === "vendas"}
              lead={lead}
              podeEditar={podeEditar}
              onRegistrar={async (valor, data) => {
                if (acaoDoMovimento === "venda" && onConcluirMovimento) {
                  await onConcluirMovimento({ tipo: "venda", descricao: String(valor), vence_em: data });
                  emitir("crm_demo_venda_registrada");
                  return;
                }
                await LeadService.addSale(lead.id, valor, data, tenantId, true);
                emitir("crm_demo_venda_registrada");
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}

function AbaDados({
  id,
  rotuloId,
  oculta,
  lead,
  tenantId,
  podeEditar,
  origens,
  onSalvo,
  onFechar,
  onRegistrarVenda,
  mostrarVendas = true,
}: {
  id: string;
  rotuloId: string;
  oculta: boolean;
  lead: FichaLead;
  tenantId: string;
  podeEditar: boolean;
  origens: EstadoDasOrigens;
  onSalvo: () => void;
  onFechar: () => void;
  onRegistrarVenda: () => void;
  mostrarVendas?: boolean;
}) {
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const gravando = useRef(false);
  const comAnotacoes = useEmDemo();
  const form = useForm<Dados>({
    resolver: zodResolver(comAnotacoes ? leadSchema : esquemaDados) as Resolver<Dados>,
    defaultValues: {
      nome: lead.nome,
      email: lead.email || "",
      telefone: lead.telefone,
      cpf: lead.cpf || "",
      data_nascimento: lead.data_nascimento || "",
      origem: lead.origem || "",
      ...(comAnotacoes ? { anotacoes: lead.anotacoes || "" } : {}),
    },
  });
  const origemTravada = lead.source === "LANDING_PAGE";

  const salvar = async (data: Dados) => {
    if (!podeEditar || gravando.current) return;
    gravando.current = true;
    setSalvando(true);
    setErro(null);
    try {
      await LeadService.update(lead.id, {
        nome: data.nome,
        email: data.email,
        telefone: data.telefone,
        cpf: data.cpf,
        data_nascimento: data.data_nascimento,
        origem: data.origem,
        ...(comAnotacoes ? { anotacoes: data.anotacoes ?? "" } : {}),
      }, tenantId);
      onSalvo();
    } catch (err) {
      setErro(mensagemDeErro(err, MSG_DADOS));
    } finally {
      gravando.current = false;
      setSalvando(false);
    }
  };

  return (
    <div role="tabpanel" id={id} aria-labelledby={rotuloId} hidden={oculta} className="flex-1 overflow-y-auto px-6 py-4">
      {erro && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{erro}</p>}
      <form onSubmit={form.handleSubmit(salvar)} noValidate className="space-y-4">
        <fieldset disabled={!podeEditar} className="space-y-4">
          <Input label="Nome" {...form.register("nome")} error={form.formState.errors.nome?.message} />
          <Input label="E-mail" type="email" {...form.register("email")} error={form.formState.errors.email?.message} />
          <Controller
            control={form.control}
            name="cpf"
            render={({ field }) => (
              <CPFInput label="CPF" {...field} error={form.formState.errors.cpf?.message} placeholder="000.000.000-00" />
            )}
          />
          <Input label="Data de Nascimento" type="date" {...form.register("data_nascimento")} error={form.formState.errors.data_nascimento?.message} />
          <Controller
            control={form.control}
            name="telefone"
            render={({ field }) => (
              <PhoneInput label="WhatsApp" {...field} error={form.formState.errors.telefone?.message} placeholder="(00) 00000-0000" />
            )}
          />
          <Controller
            control={form.control}
            name="origem"
            render={({ field }) => (
              <CampoOrigem
                id={`${id}-origem`}
                valor={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                travado={origemTravada}
                podeEditar={podeEditar}
                origens={origens}
                tenantId={tenantId}
              />
            )}
          />
          {form.formState.errors.origem && <p className="mt-1 text-xs text-red-500">{form.formState.errors.origem.message}</p>}
          {comAnotacoes && (
            <div>
              <label htmlFor={`${id}-anotacoes`} className="mb-1 block text-sm font-bold text-brand-blue">Anotações</label>
              <textarea
                id={`${id}-anotacoes`}
                {...form.register("anotacoes")}
                className="min-h-[100px] w-full rounded-md border p-2 text-sm outline-none focus:ring-2 focus:ring-brand-blue"
                placeholder="Adicione observações sobre este lead..."
              />
              {form.formState.errors.anotacoes && <p className="mt-1 text-xs text-red-500">{form.formState.errors.anotacoes.message}</p>}
            </div>
          )}
        </fieldset>

        {mostrarVendas && <VendasDoMes lead={lead} podeEditar={podeEditar} onRegistrarVenda={onRegistrarVenda} />}

        <div className="flex gap-3">
          <button type="button" onClick={onFechar} className="flex-1 rounded-md bg-gray-100 p-3 font-bold">Cancelar</button>
          {podeEditar && (
            <button type="submit" disabled={salvando} className="flex-1 rounded-md bg-brand-orange p-3 font-bold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50">
              Salvar Alterações
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

function VendasDoMes({ lead, podeEditar, onRegistrarVenda }: { lead: FichaLead; podeEditar: boolean; onRegistrarVenda: () => void }) {
  const vendas = lead.sales ?? [];
  return (
    <div className="border-t pt-4">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-sm font-black uppercase text-gray-700">Vendas do mês</h3>
        {podeEditar && lead.status === "GANHO" && (
          <button
            type="button"
            aria-label="Registrar venda"
            onClick={onRegistrarVenda}
            className="rounded border border-green-200 bg-green-50 px-2.5 py-1 text-[11px] font-black text-green-700"
          >
            $ +
          </button>
        )}
      </div>
      <div className="space-y-2">
        {vendas.length > 0 ? vendas.map((venda) => (
          <div key={venda.id} className="rounded-md border bg-gray-50 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-gray-400">{dataDaVenda(venda.data)}</span>
              <span className="font-black text-green-700">{formatarReais(venda.valor)}</span>
            </div>
            <StatusAdsDaVenda ads={venda.ads} motivo={venda.ads_motivo} />
          </div>
        )) : <p className="py-4 text-center text-xs italic text-gray-400">Nenhuma venda registrada.</p>}
      </div>
    </div>
  );
}

function dataDaVenda(valor: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(valor);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  const data = new Date(valor);
  return Number.isNaN(data.getTime()) ? valor : data.toLocaleDateString("pt-BR");
}

function formatarReais(valor: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(valor);
}

function AbaHistorico({
  id,
  rotuloId,
  ativa,
  leadId,
  tenantId,
  emailDaSessao,
  podeEditar,
}: {
  id: string;
  rotuloId: string;
  ativa: boolean;
  leadId: string;
  tenantId: string;
  emailDaSessao: string;
  podeEditar: boolean;
}) {
  const pedido = useRef(0);
  const [itens, setItens] = useState<Interacao[]>([]);
  const [cursor, setCursor] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [tipo, setTipo] = useState<TipoDeInteracao>("nota");
  const [texto, setTexto] = useState("");
  const [data, setData] = useState("");
  const [hora, setHora] = useState("");
  const [registrando, setRegistrando] = useState(false);
  const [erroRegistro, setErroRegistro] = useState<string | null>(null);
  const tituloRegistro = useId();
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [textoEditado, setTextoEditado] = useState("");
  const [dataEditada, setDataEditada] = useState("");
  const [horaEditada, setHoraEditada] = useState("");
  const enviando = useRef(false);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    if (!ativa) return;
    const atual = ++pedido.current;
    let cancelado = false;
    setCarregando(true);
    setErro(null);
    InteracaoService.listar(leadId, tenantId)
      .then((pagina) => {
        if (cancelado || atual !== pedido.current) return;
        setItens(porRecencia(pagina.itens));
        setCursor(pagina.cursor || "");
      })
      .catch((err) => {
        if (cancelado || atual !== pedido.current) return;
        setErro(mensagemDaInteracao(err, true));
      })
      .finally(() => {
        if (!cancelado && atual === pedido.current) setCarregando(false);
      });
    return () => {
      cancelado = true;
    };
  }, [ativa, leadId, tenantId]);

  const carregarMais = async () => {
    if (!cursor || enviando.current) return;
    enviando.current = true;
    setCarregandoMais(true);
    setErro(null);
    try {
      const pagina = await InteracaoService.listar(leadId, tenantId, cursor);
      setItens((atual) => porRecencia([...atual, ...pagina.itens]));
      setCursor(pagina.cursor || "");
    } catch (err) {
      setErro(mensagemDaInteracao(err, true));
    } finally {
      enviando.current = false;
      setCarregandoMais(false);
    }
  };

  const registrar = async (evento: FormEvent) => {
    evento.preventDefault();
    if (!podeEditar || enviando.current) return;
    const ocorrida = ocorridaDigitada(data, hora);
    if (ocorrida === "incompleta") {
      setErroRegistro(MSG_PARCIAL);
      return;
    }
    enviando.current = true;
    setOcupado(true);
    setErroRegistro(null);
    try {
      const criada = await InteracaoService.criar(leadId, tenantId, {
        tipo,
        texto,
        ...(ocorrida ? { ocorrida_em: ocorrida } : {}),
      });
      emitir("crm_demo_historico_registrado");
      setItens((atual) => porRecencia([criada, ...atual.filter((item) => item.id !== criada.id)]));
      setTipo("nota");
      setTexto("");
      setData("");
      setHora("");
      setRegistrando(false);
    } catch (err) {
      setErroRegistro(mensagemDaInteracao(err, false));
    } finally {
      enviando.current = false;
      setOcupado(false);
    }
  };

  const comecarEdicao = (item: Interacao) => {
    const partes = partesEmBrasilia(item.ocorrida_em);
    setEditandoId(item.id);
    setTextoEditado(item.texto);
    setDataEditada(partes.data);
    setHoraEditada(partes.hora);
    setErro(null);
  };

  const salvarEdicao = async (evento: FormEvent) => {
    evento.preventDefault();
    if (!editandoId || enviando.current) return;
    const ocorrida = ocorridaDigitada(dataEditada, horaEditada);
    if (ocorrida === "incompleta" || !ocorrida) {
      setErro(MSG_PARCIAL);
      return;
    }
    enviando.current = true;
    setOcupado(true);
    setErro(null);
    try {
      await InteracaoService.alterar(leadId, editandoId, tenantId, { texto: textoEditado, ocorrida_em: ocorrida });
      const id = editandoId;
      setItens((atual) => porRecencia(atual.map((item) => (
        item.id === id ? { ...item, texto: textoEditado, ocorrida_em: ocorrida } : item
      ))));
      setEditandoId(null);
    } catch (err) {
      setErro(mensagemDaInteracao(err, false));
    } finally {
      enviando.current = false;
      setOcupado(false);
    }
  };

  const apagar = async (item: Interacao) => {
    if (enviando.current) return;
    enviando.current = true;
    setOcupado(true);
    setErro(null);
    try {
      await InteracaoService.apagar(leadId, item.id, tenantId);
      setItens((atual) => atual.filter((outro) => outro.id !== item.id));
      if (editandoId === item.id) setEditandoId(null);
    } catch (err) {
      setErro(mensagemDaInteracao(err, false));
    } finally {
      enviando.current = false;
      setOcupado(false);
    }
  };

  const podeMexer = (autorEmail: string) => podeEditar && autorEmail !== "" && autorEmail === emailDaSessao;

  const fecharRegistro = () => {
    if (ocupado) return;
    setRegistrando(false);
    setErroRegistro(null);
    setTipo("nota");
    setTexto("");
    setData("");
    setHora("");
  };

  return (
    <div role="tabpanel" id={id} aria-labelledby={rotuloId} hidden={!ativa} className="flex-1 overflow-y-auto px-6 py-4">
      {erro && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{erro}</p>}
      {podeEditar && (
        <button type="button" onClick={() => setRegistrando(true)} disabled={ocupado} className="mb-6 w-full rounded-md bg-brand-blue p-3 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
          Novo registro
        </button>
      )}
      {registrando && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 text-gray-900" onClick={fecharRegistro}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={tituloRegistro}
            onClick={(evento) => evento.stopPropagation()}
            onKeyDown={(evento) => {
              if (evento.key === "Escape") {
                evento.stopPropagation();
                fecharRegistro();
              }
            }}
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-lg bg-white p-6 shadow-xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 id={tituloRegistro} className="text-lg font-bold">Novo registro</h2>
              <button type="button" onClick={fecharRegistro} aria-label="Fechar" className="p-2 text-gray-500 hover:text-gray-800">
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            {erroRegistro && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{erroRegistro}</p>}
            <form aria-label="Nova interação" onSubmit={registrar} className="space-y-3">
              <CamposDaOcorrencia
                tipo={tipo}
                onTipo={setTipo}
                texto={texto}
                onTexto={setTexto}
                data={data}
                onData={setData}
                hora={hora}
                onHora={setHora}
                mostrarTipo
              />
              <button type="submit" disabled={ocupado} className="w-full rounded-md bg-brand-blue p-3 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
                Registrar
              </button>
            </form>
          </div>
        </div>
      )}

      {carregando && itens.length === 0 && <p>Carregando histórico…</p>}
      {!carregando && itens.length === 0 && !erro && <p className="py-4 text-center text-sm italic text-gray-400">Nenhuma interação registrada.</p>}

      <div className="space-y-3">
        {itens.map((item) => {
          const autor = item.autor_nome || item.autor_email || "Sem autor";
          const rotulo = ROTULO[item.tipo] ?? item.tipo;
          const editando = editandoId === item.id;
          return (
            <article key={item.id} aria-label={`${rotulo} de ${autor}`} className="rounded-md border p-3">
              <p className="text-xs font-bold uppercase text-gray-500">{rotulo}</p>
              <p className="text-sm font-bold">{autor}</p>
              {editando ? (
                <form aria-label="Editar interação" onSubmit={salvarEdicao} className="mt-2 space-y-3">
                  <CamposDaOcorrencia
                    texto={textoEditado}
                    onTexto={setTextoEditado}
                    data={dataEditada}
                    onData={setDataEditada}
                    hora={horaEditada}
                    onHora={setHoraEditada}
                    mostrarTipo={false}
                  />
                  <div className="flex gap-2">
                    <button type="submit" disabled={ocupado} className="flex-1 rounded-md bg-brand-blue p-2 text-sm font-bold text-white disabled:opacity-50">Salvar interação</button>
                    <button type="button" onClick={() => setEditandoId(null)} className="flex-1 rounded-md bg-gray-100 p-2 text-sm font-bold">Cancelar edição</button>
                  </div>
                </form>
              ) : (
                <>
                  <p className="text-sm text-gray-600">{formatarOcorrida(item.ocorrida_em)}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm">{item.texto}</p>
                  {podeMexer(item.autor_email) && (
                    <div className="mt-3 flex gap-2">
                      <button type="button" onClick={() => comecarEdicao(item)} disabled={ocupado} className="rounded-md bg-gray-100 px-3 py-1.5 text-sm font-bold">Editar</button>
                      <button type="button" onClick={() => apagar(item)} disabled={ocupado} className="rounded-md bg-red-50 px-3 py-1.5 text-sm font-bold text-red-700">Apagar</button>
                    </div>
                  )}
                </>
              )}
            </article>
          );
        })}
      </div>

      {cursor !== "" && (
        <button type="button" onClick={carregarMais} disabled={carregandoMais} className="mt-4 w-full rounded-md border p-3 text-sm font-bold disabled:opacity-50">
          Carregar mais
        </button>
      )}
    </div>
  );
}

function CamposDaOcorrencia({
  tipo,
  onTipo,
  texto,
  onTexto,
  data,
  onData,
  hora,
  onHora,
  mostrarTipo,
}: {
  tipo?: TipoDeInteracao;
  onTipo?: (tipo: TipoDeInteracao) => void;
  texto: string;
  onTexto: (texto: string) => void;
  data: string;
  onData: (data: string) => void;
  hora: string;
  onHora: (hora: string) => void;
  mostrarTipo: boolean;
}) {
  const base = useId();
  return (
    <>
      {mostrarTipo && onTipo && (
        <div>
          <label htmlFor={`${base}-tipo`} className="text-xs font-bold uppercase text-gray-500">Tipo</label>
          <select
            id={`${base}-tipo`}
            value={tipo}
            onChange={(evento) => onTipo(evento.target.value as TipoDeInteracao)}
            className="mt-1 w-full rounded-md border bg-white p-2 outline-none focus:ring-2 focus:ring-brand-blue"
          >
            {TIPOS.map((opcao) => <option key={opcao.valor} value={opcao.valor}>{opcao.rotulo}</option>)}
          </select>
        </div>
      )}
      <div>
        <label htmlFor={`${base}-texto`} className="text-xs font-bold uppercase text-gray-500">Texto</label>
        <textarea
          id={`${base}-texto`}
          value={texto}
          maxLength={5000}
          onChange={(evento) => onTexto(evento.target.value)}
          className="mt-1 min-h-[100px] w-full rounded-md border p-2 text-sm outline-none focus:ring-2 focus:ring-brand-blue"
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${base}-data`} className="text-xs font-bold uppercase text-gray-500">Data</label>
          <input
            id={`${base}-data`}
            type="date"
            value={data}
            onChange={(evento) => onData(evento.target.value)}
            className="mt-1 w-full rounded-md border p-2 outline-none focus:ring-2 focus:ring-brand-blue"
          />
        </div>
        <div>
          <label htmlFor={`${base}-hora`} className="text-xs font-bold uppercase text-gray-500">Hora</label>
          <input
            id={`${base}-hora`}
            type="time"
            value={hora}
            onChange={(evento) => onHora(evento.target.value)}
            className="mt-1 w-full rounded-md border p-2 outline-none focus:ring-2 focus:ring-brand-blue"
          />
        </div>
      </div>
      <p className="text-xs text-gray-500">Horário de Brasília.</p>
    </>
  );
}

const MSG_ATIVIDADE_LISTA = "Não foi possível carregar as atividades.";
const MSG_ATIVIDADE_ACAO = "Não foi possível concluir. Tente de novo.";
const MSG_ATIVIDADE_QUANDO = "Informe a data e a hora.";

function mensagemDaAtividade(err: unknown, aoListar: boolean): string {
  const response = (err as { response?: { status?: number; data?: { error?: string; motivo?: string; permissao?: unknown } } } | null)?.response;
  const data = response?.data;
  if (response?.status === 403 && typeof data?.permissao === "string" && data.permissao.length > 0) {
    return MENSAGEM_SEM_PERMISSAO;
  }
  if (data?.error === "agenda_indisponivel") {
    return "Conecte o Google Agenda em Configurações para sincronizar.";
  }
  if (data?.error === "atividade_invalida") {
    return typeof data.motivo === "string" && data.motivo.length > 0 ? `Atividade inválida: ${data.motivo}.` : "Atividade inválida.";
  }
  return aoListar ? MSG_ATIVIDADE_LISTA : MSG_ATIVIDADE_ACAO;
}

function horarioDaAtividade(iso: string): string {
  if (Number.isNaN(Date.parse(iso))) return iso;
  return formatarAgendamento(iso);
}

function janelaDaAtividade(item: Atividade, duracaoPadrao: number): { inicio: string; fim: string } {
  const minutos = item.duracao_min && item.duracao_min > 0 ? item.duracao_min : duracaoPadrao;
  const fim = new Date(Date.parse(item.vence_em) + minutos * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  return { inicio: item.vence_em, fim };
}

function AbaAtividades({
  id,
  rotuloId,
  ativa,
  leadId,
  tenantId,
  podeEditar,
  pedidoConsulta,
  tipoInicial,
  acaoDoMovimento,
  agendaLigada = false,
  agendaConectada = false,
  duracaoPadrao = 50,
  onAgendaIndisponivel,
  onConcluirMovimento,
  onMudou,
}: {
  id: string;
  rotuloId: string;
  ativa: boolean;
  leadId: string;
  tenantId: string;
  podeEditar: boolean;
  pedidoConsulta: number;
  tipoInicial?: TipoDeAtividade;
  acaoDoMovimento?: string;
  agendaLigada?: boolean;
  agendaConectada?: boolean;
  duracaoPadrao?: number;
  onAgendaIndisponivel?: () => void;
  onConcluirMovimento?: (corpo: { tipo: string; descricao: string; vence_em: string; duracao_min?: number; lembrar_antes_min?: number; google_agenda?: boolean }) => Promise<void>;
  onMudou?: () => void;
}) {
  const emDemo = useEmDemo();
  const pedido = useRef(0);
  const geracao = useRef(0);
  const enviando = useRef(false);
  const duracaoTocada = useRef(false);
  const [itens, setItens] = useState<Atividade[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [erroRegistro, setErroRegistro] = useState<string | null>(null);
  const [registrando, setRegistrando] = useState(false);
  const [editando, setEditando] = useState<Atividade | null>(null);
  const [tipo, setTipo] = useState<TipoDeAtividade>("consulta");
  const [descricao, setDescricao] = useState("");
  const [data, setData] = useState("");
  const [hora, setHora] = useState("");
  const [duracao, setDuracao] = useState(String(duracaoPadrao));
  const [lembrete, setLembrete] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [sincronizarAgenda, setSincronizarAgenda] = useState(false);
  const [conflito, setConflito] = useState<{
    origem: "registro" | "agenda" | "edicao";
    item?: Atividade;
    data: string;
    hora: string;
    duracaoMin: number;
    intervalos: string[];
    exceto?: { inicio: string; fim: string };
  } | null>(null);
  const base = useId();

  useEffect(() => {
    if (agendaConectada) setSincronizarAgenda(true);
  }, [agendaConectada]);

  useEffect(() => {
    if (duracaoTocada.current) return;
    setDuracao(String(duracaoPadrao));
  }, [duracaoPadrao]);

  useEffect(() => {
    if (!tipoInicial || pedidoConsulta === 0) return;
    setEditando(null);
    setTipo(tipoInicial);
    setRegistrando(true);
  }, [tipoInicial, pedidoConsulta]);

  useEffect(() => {
    if (!ativa) return;
    const atual = ++pedido.current;
    const geracaoNoPedido = geracao.current;
    let cancelado = false;
    setCarregando(true);
    setErro(null);
    AtividadeService.listar(leadId, tenantId)
      .then((pagina) => {
        if (cancelado || atual !== pedido.current || geracaoNoPedido !== geracao.current) return;
        setItens(ordenarPorVencimento(pagina.itens ?? []));
      })
      .catch((err) => {
        if (cancelado || atual !== pedido.current) return;
        setErro(mensagemDaAtividade(err, true));
      })
      .finally(() => {
        if (!cancelado && atual === pedido.current) setCarregando(false);
      });
    return () => {
      cancelado = true;
    };
  }, [ativa, leadId, tenantId]);

  const minutosInformados = () => {
    const n = Number(duracao);
    return Number.isFinite(n) && n > 0 ? n : duracaoPadrao;
  };

  const gravarRegistro = async (quando: { data: string; hora: string }, ignorarConflito: boolean) => {
    if (!podeEditar || enviando.current) return;
    if (!quando.data || !quando.hora) {
      setErroRegistro(MSG_ATIVIDADE_QUANDO);
      return;
    }
    const vence = paraUTC(quando.data, quando.hora);
    const vaiParaAgenda = agendaLigada && sincronizarAgenda;
    enviando.current = true;
    setOcupado(true);
    setErroRegistro(null);
    try {
      if (vaiParaAgenda && !ignorarConflito) {
        const intervalos = await conflitosNoHorario(tenantId, vence, minutosInformados());
        if (intervalos && intervalos.length > 0) {
          setConflito({
            origem: "registro",
            data: quando.data,
            hora: quando.hora,
            duracaoMin: minutosInformados(),
            intervalos,
          });
          return;
        }
      }
      const corpo = {
        tipo,
        descricao,
        vence_em: vence,
        ...(/^\d+$/.test(duracao) ? { duracao_min: Number(duracao) } : {}),
        ...(lembrete !== "" ? { lembrar_antes_min: Number(lembrete) } : {}),
        ...(vaiParaAgenda ? { google_agenda: true } : {}),
      };
      if (onConcluirMovimento && acaoDoMovimento && tipo === acaoDoMovimento) {
        await onConcluirMovimento(corpo);
      } else {
        const criada = await AtividadeService.criar(leadId, tenantId, corpo);
        setItens((atual) => ordenarPorVencimento([criada, ...atual.filter((item) => item.id !== criada.id)]));
      }
      // Agendar é a consulta; qualquer outro tipo é atividade criada. Vale também quando a atividade
      // pedida por uma etapa obrigatória fecha o movimento.
      emitir(tipo === "consulta" ? "crm_demo_agendado" : "crm_demo_atividade_criada");
      setTipo("consulta");
      setDescricao("");
      setData("");
      setHora("");
      duracaoTocada.current = false;
      setDuracao(String(duracaoPadrao));
      setLembrete("");
      setRegistrando(false);
      setConflito(null);
      onMudou?.();
    } catch (err) {
      setErroRegistro(mensagemDaAtividade(err, false));
    } finally {
      enviando.current = false;
      setOcupado(false);
    }
  };

  const registrar = (evento: FormEvent) => {
    evento.preventDefault();
    void gravarRegistro({ data, hora }, false);
  };

  const limparFormulario = () => {
    setEditando(null);
    setTipo("consulta");
    setDescricao("");
    setData("");
    setHora("");
    duracaoTocada.current = false;
    setDuracao(String(duracaoPadrao));
    setLembrete("");
    setErroRegistro(null);
  };

  const fecharFormulario = () => {
    if (ocupado) return;
    setRegistrando(false);
    if (editando) limparFormulario();
  };

  const comecarEdicao = (item: Atividade) => {
    const partes = partesEmBrasilia(item.vence_em);
    setEditando(item);
    setTipo(item.tipo);
    setDescricao(item.descricao);
    setData(partes.data);
    setHora(partes.hora);
    duracaoTocada.current = true;
    setDuracao(String(item.duracao_min && item.duracao_min > 0 ? item.duracao_min : duracaoPadrao));
    setLembrete(item.lembrar_antes_min !== undefined ? String(item.lembrar_antes_min) : "");
    setErroRegistro(null);
    setRegistrando(true);
  };

  const gravarEdicao = async (item: Atividade, quando: { data: string; hora: string }, ignorarConflito: boolean) => {
    if (!podeEditar || enviando.current) return;
    if (!quando.data || !quando.hora) {
      setErroRegistro(MSG_ATIVIDADE_QUANDO);
      return;
    }
    const vence = paraUTC(quando.data, quando.hora);
    const naAgenda = item.google_situacao === "ok" && !!item.google_evento_link;
    enviando.current = true;
    setOcupado(true);
    setErroRegistro(null);
    try {
      if (naAgenda && !ignorarConflito) {
        const intervalos = await conflitosNoHorario(tenantId, vence, minutosInformados(), undefined, janelaDaAtividade(item, duracaoPadrao));
        if (intervalos && intervalos.length > 0) {
          setConflito({
            origem: "edicao",
            item,
            data: quando.data,
            hora: quando.hora,
            duracaoMin: minutosInformados(),
            intervalos,
            exceto: janelaDaAtividade(item, duracaoPadrao),
          });
          return;
        }
      }
      const atualizada = await AtividadeService.alterar(leadId, item.id, tenantId, {
        tipo,
        descricao,
        vence_em: vence,
        ...(/^\d+$/.test(duracao) ? { duracao_min: Number(duracao) } : {}),
        ...(lembrete !== "" ? { lembrar_antes_min: Number(lembrete) } : {}),
      });
      setItens((atual) => ordenarPorVencimento(atual.map((outro) => (outro.id === item.id ? atualizada : outro))));
      if (naAgenda && (atualizada.google_situacao !== "ok" || !atualizada.google_evento_link)) {
        setErro("A atividade foi salva, mas o evento da agenda não foi atualizado.");
      }
      limparFormulario();
      setRegistrando(false);
      setConflito(null);
      onMudou?.();
    } catch (err) {
      setErroRegistro(mensagemDaAtividade(err, false));
    } finally {
      enviando.current = false;
      setOcupado(false);
    }
  };

  const mudarSituacao = async (item: Atividade, acao: "concluir" | "cancelar") => {
    if (!podeEditar || enviando.current) return;
    enviando.current = true;
    setOcupado(true);
    setErro(null);
    try {
      const atualizada = acao === "concluir"
        ? await AtividadeService.concluir(leadId, item.id, tenantId)
        : await AtividadeService.cancelar(leadId, item.id, tenantId);
      setItens((atual) => ordenarPorVencimento(atual.map((outro) => (outro.id === item.id ? atualizada : outro))));
      onMudou?.();
    } catch (err) {
      setErro(mensagemDaAtividade(err, false));
    } finally {
      enviando.current = false;
      setOcupado(false);
    }
  };

  const sincronizarItem = async (item: Atividade, quando?: { data: string; hora: string }, ignorarConflito = false) => {
    if (!podeEditar || enviando.current) return;
    const partes = quando ?? partesEmBrasilia(item.vence_em);
    const vence = paraUTC(partes.data, partes.hora);
    const minutos = item.duracao_min && item.duracao_min > 0 ? item.duracao_min : duracaoPadrao;
    enviando.current = true;
    setOcupado(true);
    setErro(null);
    try {
      if (!ignorarConflito) {
        const intervalos = await conflitosNoHorario(tenantId, vence, minutos);
        if (intervalos && intervalos.length > 0) {
          setConflito({ origem: "agenda", item, data: partes.data, hora: partes.hora, duracaoMin: minutos, intervalos });
          return;
        }
      }
      const mesmoHorario = Date.parse(vence) === Date.parse(item.vence_em);
      const atualizada = mesmoHorario
        ? await AtividadeService.sincronizar(leadId, item.id, tenantId)
        : await AtividadeService.sincronizar(leadId, item.id, tenantId, { vence_em: vence });
      geracao.current += 1;
      setItens((atual) => ordenarPorVencimento(atual.map((outro) => (outro.id === item.id ? atualizada : outro))));
      if (atualizada.google_situacao !== "ok" || !atualizada.google_evento_link) {
        setErro("Não foi possível pôr na sua agenda. Tente de novo.");
      }
      setConflito(null);
    } catch (err) {
      const data = (err as { response?: { data?: { error?: string } } } | null)?.response?.data;
      if (data?.error === "agenda_indisponivel") onAgendaIndisponivel?.();
      setErro(mensagemDaAtividade(err, false));
    } finally {
      enviando.current = false;
      setOcupado(false);
    }
  };

  return (
    <div role="tabpanel" id={id} aria-labelledby={rotuloId} hidden={!ativa} className="flex-1 overflow-y-auto px-6 py-4">
      {erro && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{erro}</p>}
      {podeEditar && (
        <button type="button" onClick={() => { limparFormulario(); setRegistrando(true); }} disabled={ocupado} className="mb-6 w-full rounded-md bg-brand-blue p-3 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
          Nova atividade
        </button>
      )}
      {registrando && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 text-gray-900" onClick={fecharFormulario}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${base}-titulo`}
            onClick={(evento) => evento.stopPropagation()}
            onKeyDown={(evento) => {
              if (evento.key === "Escape") {
                evento.stopPropagation();
                fecharFormulario();
              }
            }}
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-lg bg-white p-6 shadow-xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 id={`${base}-titulo`} className="text-lg font-bold">{editando ? "Editar atividade" : "Nova atividade"}</h2>
              <button type="button" onClick={fecharFormulario} aria-label="Fechar" className="p-2 text-gray-500 hover:text-gray-800">
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            {erroRegistro && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{erroRegistro}</p>}
            <form aria-label={editando ? "Editar atividade" : "Nova atividade"} onSubmit={editando ? (evento) => { evento.preventDefault(); void gravarEdicao(editando, { data, hora }, false); } : registrar} noValidate className="space-y-3">
          <div>
            <label htmlFor={`${base}-tipo`} className="text-xs font-bold uppercase text-gray-500">Tipo</label>
            <select
              id={`${base}-tipo`}
              value={tipo}
              onChange={(evento) => setTipo(evento.target.value as TipoDeAtividade)}
              className="mt-1 w-full rounded-md border bg-white p-2 outline-none focus:ring-2 focus:ring-brand-blue"
            >
              {TIPOS_DE_ATIVIDADE.map((opcao) => <option key={opcao.valor} value={opcao.valor}>{opcao.rotulo}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${base}-descricao`} className="text-xs font-bold uppercase text-gray-500">Descrição</label>
            <textarea
              id={`${base}-descricao`}
              value={descricao}
              onChange={(evento) => setDescricao(evento.target.value)}
              className="mt-1 min-h-[80px] w-full rounded-md border p-2 text-sm outline-none focus:ring-2 focus:ring-brand-blue"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${base}-data`} className="text-xs font-bold uppercase text-gray-500">Data</label>
              <input
                id={`${base}-data`}
                type="date"
                value={data}
                onChange={(evento) => setData(evento.target.value)}
                className="mt-1 w-full rounded-md border p-2 outline-none focus:ring-2 focus:ring-brand-blue"
              />
            </div>
            <div>
              <label htmlFor={`${base}-hora`} className="text-xs font-bold uppercase text-gray-500">Hora</label>
              <input
                id={`${base}-hora`}
                type="time"
                value={hora}
                onChange={(evento) => setHora(evento.target.value)}
                className="mt-1 w-full rounded-md border p-2 outline-none focus:ring-2 focus:ring-brand-blue"
              />
            </div>
          </div>
          <p className="text-xs text-gray-500">Horário de Brasília.</p>
          <div>
            <label htmlFor={`${base}-duracao`} className="text-xs font-bold uppercase text-gray-500">Duração (min)</label>
            <input
              id={`${base}-duracao`}
              inputMode="numeric"
              value={duracao}
              onChange={(evento) => {
                duracaoTocada.current = true;
                setDuracao(evento.target.value);
              }}
              className="mt-1 w-full rounded-md border p-2 outline-none focus:ring-2 focus:ring-brand-blue"
            />
          </div>
          <div>
            <label htmlFor={`${base}-lembrete`} className="text-xs font-bold uppercase text-gray-500">Lembrete</label>
            <select
              id={`${base}-lembrete`}
              value={lembrete}
              onChange={(evento) => setLembrete(evento.target.value)}
              className="mt-1 w-full rounded-md border bg-white p-2 outline-none focus:ring-2 focus:ring-brand-blue"
            >
              {LEMBRETES_DE_ATIVIDADE.map((opcao) => <option key={opcao.rotulo} value={opcao.valor}>{opcao.rotulo}</option>)}
            </select>
          </div>
          {emDemo && !editando && <p className="text-xs text-gray-600">{TEXTO_GOOGLE_AGENDA_DA_DEMO}</p>}
          {agendaLigada && !editando && (
            <div>
              <label className="flex items-center gap-2 text-sm font-bold text-gray-800">
                <input
                  type="checkbox"
                  checked={agendaConectada && sincronizarAgenda}
                  disabled={!agendaConectada || ocupado}
                  onChange={(evento) => setSincronizarAgenda(evento.target.checked)}
                />
                Sincronizar com o Google Calendar
              </label>
              {!agendaConectada && (
                <p className="mt-1 text-xs text-gray-600">
                  Conecte o Google Agenda em <a href="/settings?aba=google-agenda" className="font-bold text-brand-blue">Configurações</a> para sincronizar.
                </p>
              )}
            </div>
          )}
          {editando?.google_situacao === "ok" && editando.google_evento_link && (
            <p className="text-xs text-gray-600">Esta atividade está na agenda. Salvar atualiza o evento.</p>
          )}
          <button type="submit" disabled={ocupado} className="w-full rounded-md bg-brand-blue p-3 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
            {editando ? "Salvar atividade" : "Registrar atividade"}
          </button>
            </form>
          </div>
        </div>
      )}
      {conflito && (
        <ModalDeConflito
          data={conflito.data}
          hora={conflito.hora}
          duracaoMin={conflito.duracaoMin}
          tenantId={tenantId}
          intervalos={conflito.intervalos}
          exceto={conflito.exceto}
          onCancelar={() => setConflito(null)}
          onSalvar={(novaData, novaHora, mesmoAssim) => {
            const pedido = conflito;
            setConflito(null);
            setData(novaData);
            setHora(novaHora);
            if (pedido.origem === "registro") {
              void gravarRegistro({ data: novaData, hora: novaHora }, mesmoAssim);
            } else if (pedido.origem === "edicao" && pedido.item) {
              void gravarEdicao(pedido.item, { data: novaData, hora: novaHora }, mesmoAssim);
            } else if (pedido.item) {
              void sincronizarItem(pedido.item, { data: novaData, hora: novaHora }, mesmoAssim);
            }
          }}
        />
      )}

      {carregando && itens.length === 0 && <p>Carregando atividades…</p>}
      {!carregando && itens.length === 0 && !erro && <p className="py-4 text-center text-sm italic text-gray-400">Nenhuma atividade registrada.</p>}

      <div className="space-y-3">
        {itens.map((item) => {
          const rotulo = rotuloDaAtividade(item.tipo);
          const lembreteItem = textoDoLembrete(item.lembrar_antes_min);
          const duracaoItem = textoDaDuracao(item.duracao_min);
          return (
            <article key={item.id} aria-label={`${rotulo}: ${item.descricao}`} className="rounded-md border p-3">
              <p className="text-xs font-bold uppercase text-gray-500">{rotulo}</p>
              <p className="text-sm text-gray-600">{horarioDaAtividade(item.vence_em)}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm">{item.descricao}</p>
              <p className="mt-1 text-xs font-bold text-gray-500">{textoDaSituacao(item.situacao)}</p>
              {lembreteItem && <p className="text-xs text-gray-500">{lembreteItem}</p>}
              {duracaoItem && <p className="text-xs text-gray-500">{duracaoItem}</p>}
              {item.google_situacao === "ok" && item.google_evento_link && (
                <p className="mt-1 text-xs font-bold text-gray-700">
                  Na agenda · <a href={item.google_evento_link} target="_blank" rel="noopener noreferrer" className="text-brand-blue">Abrir evento</a>
                </p>
              )}
              {agendaLigada && podeEditar && !(item.google_situacao === "ok" && item.google_evento_link) && (
                <>
                  <p className="mt-1 text-xs font-bold text-gray-700">
                    <button type="button" onClick={() => sincronizarItem(item)} disabled={ocupado} className="border-0 bg-transparent p-0 font-bold text-brand-blue disabled:opacity-50">Adicionar à agenda</button>
                  </p>
                  {!agendaConectada && (
                    <p className="mt-1 text-xs text-gray-600">
                      Conecte o Google Agenda em <a href="/settings?aba=google-agenda" className="font-bold text-brand-blue">Configurações</a> para sincronizar.
                    </p>
                  )}
                </>
              )}
              {podeEditar && (
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={() => comecarEdicao(item)} disabled={ocupado} className="rounded-md bg-gray-100 px-3 py-1.5 text-sm font-bold disabled:opacity-50">Editar</button>
                  {item.situacao === "pendente" && (
                    <>
                      <button type="button" onClick={() => mudarSituacao(item, "concluir")} disabled={ocupado} className="rounded-md bg-brand-blue px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">Concluir</button>
                      <button type="button" onClick={() => mudarSituacao(item, "cancelar")} disabled={ocupado} className="rounded-md bg-gray-100 px-3 py-1.5 text-sm font-bold disabled:opacity-50">Cancelar</button>
                    </>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

function AbaVendas({
  id,
  rotuloId,
  ativa,
  lead,
  podeEditar,
  onRegistrar,
}: {
  id: string;
  rotuloId: string;
  ativa: boolean;
  lead: FichaLead;
  podeEditar: boolean;
  onRegistrar: (valor: number, data: string) => Promise<void>;
}) {
  const [valor, setValor] = useState("");
  const [data, setData] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const vendas = lead.sales ?? [];

  const registrar = async (evento: FormEvent) => {
    evento.preventDefault();
    const numero = Number(valor.replace(",", "."));
    if (!data || !(numero > 0)) {
      setErro("Informe o valor e a data.");
      return;
    }
    setOcupado(true);
    setErro(null);
    try {
      await onRegistrar(numero, data);
      setValor("");
      setData("");
    } catch (err) {
      setErro(mensagemDeErro(err, "Não foi possível registrar a venda."));
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div role="tabpanel" id={id} aria-labelledby={rotuloId} hidden={!ativa} className="flex-1 overflow-y-auto px-6 py-4">
      {erro && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{erro}</p>}
      {podeEditar && (
        <form aria-label="Nova venda" onSubmit={registrar} className="mb-6 space-y-3">
          <div>
            <label htmlFor={`${id}-valor`} className="text-xs font-bold uppercase text-gray-500">Valor</label>
            <input id={`${id}-valor`} value={valor} onChange={(evento) => setValor(evento.target.value)} className="mt-1 w-full rounded-md border p-2" />
          </div>
          <div>
            <label htmlFor={`${id}-data`} className="text-xs font-bold uppercase text-gray-500">Data</label>
            <input id={`${id}-data`} type="date" value={data} onChange={(evento) => setData(evento.target.value)} className="mt-1 w-full rounded-md border p-2" />
          </div>
          <button type="submit" disabled={ocupado} className="w-full rounded-md bg-brand-blue p-3 font-bold text-white disabled:opacity-50">Registrar venda</button>
        </form>
      )}
      {vendas.length > 0 ? vendas.map((venda) => (
        <article key={venda.id} aria-label={`Venda ${formatarReais(venda.valor)}`} className="mb-2 rounded-md border bg-gray-50 p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-gray-400">{dataDaVenda(venda.data)}</span>
            <span className="font-black text-green-700">{formatarReais(venda.valor)}</span>
          </div>
          <StatusAdsDaVenda ads={venda.ads} motivo={venda.ads_motivo} />
        </article>
      )) : <p className="py-4 text-center text-sm italic text-gray-400">Nenhuma venda registrada.</p>}
    </div>
  );
}
