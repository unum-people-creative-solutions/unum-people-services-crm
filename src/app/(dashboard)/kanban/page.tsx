"use client";

import { Fragment, useEffect, useState, useRef, Suspense, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { DragDropContext, Droppable, Draggable } from "@hello-pangea/dnd";
import api, { AtividadeService, FunilService, LeadService, TenantService, LeadData, LeadSale, MonthSale, mensagemDeErro, GoogleAgendaService, type AgendamentoNoGoogle, type Atividade, type AcaoDaColuna, type ExigenciaDaAcao, type PapelEtapa, type TipoDeAtividade } from "@/services/api";
import { useFunil } from "@/hooks/useFunil";
import { useOrigens } from "@/hooks/useOrigens";
import { CampoOrigem } from "@/components/CampoOrigem";
import { adicionar, definirAcao, iniciar, mover, moverParaDireita, moverParaEsquerda, paraPedido, podeAdicionar, remover, renomear, type Rascunho } from "@/lib/editorDoFunil";
import { BarraDoEditor, BotaoAdicionar, BotaoRemover, ColunaArrastavel, FaixaDoFunil, mensagemDeErroDoFunil, NomeDaColuna, SeletorDaAcao, SetasDaColuna } from "./_components/EditorDoFunil";
import { FiltroDoQuadro } from "./_components/FiltroDoQuadro";
import { FichaDoLead } from "./_components/FichaDoLead";
import { AdiarLead, type PedidoDeAdiar } from "./_components/AdiarLead";
import { useAuthStore } from "@/store/authStore";
import { useTenant } from "@/contexts/TenantContext";
import { useAcessosDoCRM } from "@/contexts/AcessosContext";
import { useFlag } from "@/hooks/useFlag";
import { useEmDemo } from "@/demo/DemoContext";
import { emitir } from "@/demo/jornada";
import { AUTOR_DA_DEMO } from "@/demo/exemplo";
import { Plus, X, LogOut, Settings, DollarSign, AlertCircle, Calendar, Eye, EyeOff, Users, Edit2, Mail, Phone, User, Search, TrendingUp, RefreshCw, HelpCircle, Tag, ExternalLink, LayoutGrid, ArrowRightLeft, MessageCircle, Clock, Trash2, AlertTriangle } from "lucide-react";
import { logoutFromHostedUI } from "@/lib/pkce";

import Link from "next/link";
import Image from "next/image";
import Navbar from "@/components/Navbar";
import { motion, AnimatePresence } from "framer-motion";
import * as XLSX from "xlsx";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { leadSchema } from "@/lib/validations";
import { ganhoRange, todayLocalISODate, formatCalendarDate } from "@/lib/dates";
import { Input } from "@/components/ui/Input";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { CPFInput } from "@/components/ui/CPFInput";
import { z } from "zod";
import { StatusAdsDaVenda } from "@/components/StatusAdsDaVenda";
import { AgendamentoModal } from "@/components/AgendamentoModal";
import { corDeInatividade, formatarAgendamento, linkDeLembrete, mensagemDeLembrete, ordenarAgendados, referenciaDeInatividade } from "@/lib/agendamento";
import { proximaPendente, rotuloDaAtividade, temPendenteHoje, temPendenteNoFuturo } from "@/lib/atividades";
import { mensagemDoAdiar, retomarPendenteNoFuturo } from "@/lib/adiar";

type LeadFormValues = z.infer<typeof leadSchema>;

// `origemId` é a coluna de onde o card saiu, obrigatória para todo chamador: soltar na mesma coluna
// não é mover de etapa e não emite `crm_demo_card_movido`.
type OpcoesDoMovimento = { origemId: string; valor?: number; dataVenda?: string; removerDaAgenda?: boolean };
type ColunaQuadro = { id: string; title: string; order: number; papel: PapelEtapa; chave: string; removivel: boolean; movivel: boolean; acao: AcaoDaColuna; exigencia?: ExigenciaDaAcao };

// Helpers de Formatação
const formatCurrency = (value: number) => {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
};

const maskCurrency = (value: string) => {
  if (!value) return "";
  const cleanValue = value.replace(/\D/g, "");
  const numberValue = (Number(cleanValue) / 100).toFixed(2).replace(".", ",");
  return numberValue.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
};

const unmaskCurrency = (value: string) => {
  if (!value) return 0;
  return Number(value.replace(/\./g, "").replace(",", "."));
};

// Converte string YYYY-MM-DD ou ISO para Date local sem problemas de fuso horário
const parseSafeDate = (dateStr: any) => {
  if (!dateStr) return new Date();
  
  // Se for string, tenta extrair YYYY-MM-DD para criar data local
  if (typeof dateStr === "string") {
    const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      const year = parseInt(match[1], 10);
      const month = parseInt(match[2], 10);
      const day = parseInt(match[3], 10);
      return new Date(year, month - 1, day);
    }
  }

  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? new Date() : d;
};

// Helper para Inatividade: a cor vem da regra única (lib/agendamento, D-AG-7),
// contada a partir da referência (em "Agendados", o maior entre updated_at e agendado_em).
const getInactivityStatus = (lead: any, columnId: string, papel?: PapelEtapa, isento = false) => {
  // Cores (Classes completas para o Tailwind extrair)
  const BLUE = "bg-blue-600";
  const ORANGE = "bg-orange-500";
  const RED = "bg-red-600";

  const defaultStatus = { color: BLUE, animate: false, message: "", showTooltip: false };
  // Atividade pendente no futuro: o lead não conta como parado (D-F3-6).
  if (isento) return defaultStatus;

  const now = new Date();
  const cor = corDeInatividade(lead, columnId, now, papel);
  const referencia = referenciaDeInatividade(lead, columnId);
  if (cor === "azul" || !referencia) return defaultStatus;

  const diffMs = now.getTime() - referencia.getTime();
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));

  if (cor === "vermelho") {
    return { 
      color: RED, 
      animate: false, 
      message: `Inatividade crítica: mais de ${diffHours}h sem atualizações. Recomendado: Contato urgente.`,
      showTooltip: true 
    };
  }
  return { 
    color: ORANGE, 
    animate: true, 
    message: `Atenção: ${diffHours}h de inatividade. Recomendado: Enviar follow-up.`,
    showTooltip: true 
  };
};

function KanbanContent() {
  const searchParams = useSearchParams();
  const { session, logout, setSession } = useAuthStore();
  // Sob /demo a empresa é a da demonstração: a sessão do CRM com login nunca é reescrita.
  const emDemo = useEmDemo();
  const {
    activeTenantId,
    activeTenantName,
    availableTenants,
    isMultiTenant,
    switchTenant,
    isLoadingTenants,
  } = useTenant();

  // Negar enquanto carrega, com erro, ou sem a permissão.
  const { carregando: carregandoAcessos, erro: erroAcessos, pode } = useAcessosDoCRM();
  const podeEditar = pode("crm.lead.editar");
  const podeVer = pode("crm.lead.ver");

  // Flag crm-agendamento (spec crm-agendamento-e-lembretes RF-78): desligada, o quadro
  // é o de antes da feature. O ref deixa o loadLeads ler o valor atual sem recarregar.
  const agendamentoLigado = useFlag("crm-agendamento");
  const agendamentoLigadoRef = useRef(agendamentoLigado);
  agendamentoLigadoRef.current = agendamentoLigado;
  // Google Agenda (spec crm-google-agenda RF-28): só com crm-google-agenda e crm-agendamento ligadas.
  const googleAgendaFlag = useFlag("crm-google-agenda");
  const googleAgendaLigada = agendamentoLigado && googleAgendaFlag;
  // INT-13: desligada, o lápis segue no modal de hoje. INT-12: ligada, abre a gaveta.
  const interacoesLigadas = useFlag("crm-interacoes");
  // ATV-06: desligada, o quadro e o modal de agendamento de hoje permanecem.
  const atividadesLigadas = useFlag("crm-atividades");
  const adiarLigado = useFlag("crm-adiar") && atividadesLigadas;

  // Colunas vêm do funil da empresa (FUN-02). Sem funil, o quadro não inventa o padrão (FUN-03).
  const { funil, erro: erroFunil, recarregar, substituir } = useFunil();
  // Origens do lead da empresa (spec crm-origens-personalizadas): uma leitura para os 3 campos.
  const origens = useOrigens();
  const origemPadrao = origens.origens?.itens[0] ?? "Indicação";
  const podeEditarFunil = useFlag("crm-funil-editavel") && pode("crm.funil.editar");
  const [editando, setEditando] = useState(false);
  const [colunaSumiu, setColunaSumiu] = useState(false);
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);
  const [erroEditor, setErroEditor] = useState<{ texto: string; recarregar: boolean } | null>(null);
  const [salvandoFunil, setSalvandoFunil] = useState(false);
  const gravandoFunil = useRef(false);
  const [focoChave, setFocoChave] = useState<string | null>(null);
  const empresaDoEditor = useRef(activeTenantId);
  if (empresaDoEditor.current !== activeTenantId) {
    empresaDoEditor.current = activeTenantId;
    if (editando) {
      setEditando(false);
      setRascunho(null);
      setErroEditor(null);
      setFocoChave(null);
    }
  }

  const paraColuna = (etapa: { id: string; nome: string; papel: PapelEtapa; removivel: boolean; movivel: boolean; chave?: string; acao?: AcaoDaColuna; exigencia?: ExigenciaDaAcao }, order: number): ColunaQuadro => {
    const acao = etapa.acao ?? (etapa.id === 'AGENDADO' ? 'consulta' : etapa.id === 'GANHO' ? 'venda' : 'nenhuma');
    const exigencia = acao === 'nenhuma' ? undefined : (etapa.exigencia ?? (etapa.id === 'GANHO' ? 'obrigatoria' : 'opcional'));
    return {
      id: etapa.id,
      title: etapa.nome,
      order,
      papel: etapa.papel,
      chave: etapa.chave || etapa.id,
      removivel: etapa.removivel,
      movivel: etapa.movivel,
      acao,
      exigencia,
    };
  };
  const colunasSalvas = (funil?.etapas ?? []).map((etapa, order) => paraColuna(etapa, order));
  const colunasRef = useRef(colunasSalvas);
  colunasRef.current = colunasSalvas;
  const colunas = (editando && rascunho ? rascunho.etapas : (funil?.etapas ?? [])).map((etapa, order) => paraColuna(etapa, order));
  const prevFunil = useRef<typeof funil>(null);
  const podeConectarGoogleAgenda = session?.role === "GlobalAdmin" || pode("crm.integracoes.gerir");

  // "Acessar CRM" na lista de tenants abre /kanban?tenant_id=<id>. Aplica uma
  // vez por valor, depois que a lista carrega (o switchTenant recusa tenant
  // bloqueado); uma troca posterior pelo seletor não é desfeita. Enquanto o
  // pedido não foi tratado, o quadro não carrega: senão buscaria os leads do
  // tenant antigo, e a resposta atrasada poderia sobrescrever o quadro.
  const requestedTenantId = searchParams.get("tenant_id");
  const [handledTenantRequest, setHandledTenantRequest] = useState<string | null>(null);
  const waitingForRequestedTenant = !!requestedTenantId && handledTenantRequest !== requestedTenantId;
  useEffect(() => {
    if (!requestedTenantId || isLoadingTenants) return;
    if (handledTenantRequest === requestedTenantId) return;
    if (requestedTenantId !== activeTenantId) {
      switchTenant(requestedTenantId);
    }
    setHandledTenantRequest(requestedTenantId);
  }, [requestedTenantId, isLoadingTenants, handledTenantRequest, activeTenantId, switchTenant]);

  const [boardData, setBoardData] = useState<any>({});
  const [loading, setLoading] = useState(true);
  
  // Modais
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [ficha, setFicha] = useState<any>(null);
  const [fichaPedido, setFichaPedido] = useState<{ aba: "dados" | "historico" | "atividades" | "vendas"; consulta: number; tipo?: string }>({ aba: "dados", consulta: 0 });
  const [movimento, setMovimento] = useState<null | { leadId: string; origem: string; destino: string; acao: AcaoDaColuna; removerDaAgenda?: boolean }>(null);
  const [atividadesPorLead, setAtividadesPorLead] = useState<Record<string, Atividade[]>>({});
  const [erroAtividades, setErroAtividades] = useState<string | null>(null);
  const [soHoje, setSoHoje] = useState(false);
  const [soAdiados, setSoAdiados] = useState(false);
  const [adiarAlvo, setAdiarAlvo] = useState<{ id: string } | null>(null);
  const [erroAdiar, setErroAdiar] = useState<string | null>(null);
  const [enviandoAdiar, setEnviandoAdiar] = useState(false);
  const enviandoAdiarRef = useRef(false);
  const [erroRetomar, setErroRetomar] = useState<string | null>(null);
  const [retomandoId, setRetomandoId] = useState<string | null>(null);
  const retomandoRef = useRef(false);
  const [versaoAtividades, setVersaoAtividades] = useState(0);
  const pedidoAtividades = useRef(0);
  const empresaDaFicha = useRef(activeTenantId);
  if (empresaDaFicha.current !== activeTenantId) {
    empresaDaFicha.current = activeTenantId;
    if (ficha) setFicha(null);
  }
  const [isSaleModalOpen, setIsSaleModalOpen] = useState(false);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [isNewSaleModalOpen, setIsNewSaleModalOpen] = useState(false);
  const [isQuickMoveModalOpen, setIsQuickMoveModalOpen] = useState(false);
  const [isDeleteConfirmModalOpen, setIsDeleteConfirmModalOpen] = useState(false);
  const [deleteConfirmationText, setDeleteConfirmText] = useState("");
  
  const [showRevenue, setShowRevenue] = useState(false);

  // Vendas do mês selecionado (fonte do Faturamento e da exportação — RF-09/RF-10)
  const [monthSales, setMonthSales] = useState<MonthSale[]>([]);
  const [salesError, setSalesError] = useState(false);
  const salesRequestId = useRef(0);
  
  const [quickMoveLead, setQuickMoveLead] = useState<any>(null);
  const [saleValueMasked, setSaleValueMasked] = useState("");
  const [saleDate, setSaleDate] = useState(todayLocalISODate());
  const [pendingMove, setPendingMove] = useState<any>(null);
  // Trava de clique duplo em "Confirmar Venda" (a ref bloqueia reenvios antes do re-render)
  const [isSubmittingSale, setIsSubmittingSale] = useState(false);
  const submittingSaleRef = useRef(false);

  // Agendamento (spec crm-agendamento-e-lembretes RF-53/RF-54): o modal pede data
  // e hora ao mover para "Agendados" (modo mover) ou ao alterar o horário (modo alterar).
  const [agendamento, setAgendamento] = useState<{ leadId: string; nome: string; modo: "mover" | "alterar"; valorInicial?: string; duracaoMin?: number; temEvento: boolean } | null>(null);
  const [enviandoAgendamento, setEnviandoAgendamento] = useState(false);
  const [erroAgendamento, setErroAgendamento] = useState<string | null>(null);
  const enviandoAgendamentoRef = useRef(false);

  // Google Agenda no quadro (crm-google-agenda RF-24 a RF-26).
  const [avisoAgendaFalhou, setAvisoAgendaFalhou] = useState(false);
  const [saidaDaAgenda, setSaidaDaAgenda] = useState<{ draggableId: string; destinationId: string; sourceId: string } | null>(null);
  const [tentandoNaAgenda, setTentandoNaAgenda] = useState<Record<string, boolean>>({});
  const [erroNaAgenda, setErroNaAgenda] = useState<Record<string, boolean>>({});

  // Forms
  const createLeadForm = useForm<LeadFormValues>({
    resolver: zodResolver(leadSchema),
    defaultValues: {
      origem: "Indicação"
    }
  });

  const editLeadForm = useForm<LeadFormValues>({
    resolver: zodResolver(leadSchema),
  });

  // O padrão do modal de criar é o 1º item da lista da conta. Quando a lista chega (ou muda), só
  // troca se o campo ainda está no padrão anterior: o que a pessoa escolheu fica.
  const origemPadraoAplicada = useRef("Indicação");
  useEffect(() => {
    if (createLeadForm.getValues("origem") === origemPadraoAplicada.current) {
      createLeadForm.setValue("origem", origemPadrao);
    }
    origemPadraoAplicada.current = origemPadrao;
  }, [origemPadrao, createLeadForm]);

  const [editingLeadId, setEditingLeadId] = useState<string | null>(null);
  const [editingLeadSales, setEditingLeadSales] = useState<LeadSale[]>([]);
  const [editingLeadStatus, setEditingLeadStatus] = useState<string>("");
  const [editingLeadSource, setEditingLeadSource] = useState<string>("");

  // Estados para Busca de Nova Venda
  const [customerSearchQuery, setCustomerSearchQuery] = useState("");
  const [foundCustomers, setFoundCustomers] = useState<any[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<any>(null);

  // Controle de Tenant

  // Lógica de Filtro de Mês
  const now = new Date();
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth());
  const [selectedYear, setSelectedYear] = useState(now.getFullYear());

  const [isMobile, setIsMobile] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  // Função para exportar Excel de vendas e leads
  const handleExportSales = () => {
    if (salesError) {
      alert("Não foi possível carregar as vendas do mês. Atualize e tente de novo.");
      return;
    }

    setIsExporting(true);
    try {
      if (monthSales.length === 0) {
        alert("Nenhuma venda encontrada no período selecionado.");
        setIsExporting(false);
        return;
      }

      // 1. DADOS PARA A ABA DE RESUMO (Primeira Aba): uma linha por lead_id
      const salesByLead = new Map<string, MonthSale[]>();
      monthSales.forEach((sale) => {
        const list = salesByLead.get(sale.lead_id);
        if (list) list.push(sale);
        else salesByLead.set(sale.lead_id, [sale]);
      });

      const summaryData: any[] = [];
      let grandTotal = 0;

      salesByLead.forEach((leadSales) => {
        const lead = leadSales[0];
        const totalLeadSales = leadSales.reduce((sum, s) => sum + s.valor, 0);
        grandTotal += totalLeadSales;

        summaryData.push({
          "Nome do Cliente": lead.nome,
          "E-mail": lead.email,
          "Telefone": lead.telefone || "N/A",
          "CPF": lead.cpf || "N/A",
          "Data Nasc.": lead.data_nascimento ? formatCalendarDate(lead.data_nascimento) : "N/A",
          "Origem": lead.origem,
          "Qtd. Vendas": leadSales.length,
          "Total de Vendas (R$)": totalLeadSales
        });
      });

      // Adiciona linha de TOTAL no Resumo
      summaryData.push({
        "Nome do Cliente": "TOTAL GERAL",
        "E-mail": "",
        "Telefone": "",
        "CPF": "",
        "Data Nasc.": "",
        "Origem": "",
        "Qtd. Vendas": "",
        "Total de Vendas (R$)": grandTotal
      });

      // 2. DADOS PARA A ABA DE VENDAS DETALHADAS (Segunda Aba): uma linha por venda
      const detailedData: any[] = monthSales.map((sale) => ({
        "Nome do Cliente": sale.nome,
        "E-mail": sale.email,
        "CPF": sale.cpf || "N/A",
        "Data Nasc.": sale.data_nascimento ? formatCalendarDate(sale.data_nascimento) : "N/A",
        "Valor da Venda (R$)": sale.valor,
        "Data da Venda": formatCalendarDate(sale.data)
      }));

      // Criação do Livro e Abas
      const wb = XLSX.utils.book_new();

      // Aba 1: Resumo
      const wsSummary = XLSX.utils.json_to_sheet(summaryData);
      const summaryCols = [{ wch: 35 }, { wch: 35 }, { wch: 20 }, { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 25 }];
      wsSummary['!cols'] = summaryCols;
      XLSX.utils.book_append_sheet(wb, wsSummary, "Resumo");

      // Aba 2: Vendas Detalhadas
      const wsDetailed = XLSX.utils.json_to_sheet(detailedData);
      const detailedCols = [{ wch: 35 }, { wch: 35 }, { wch: 15 }, { wch: 15 }, { wch: 20 }, { wch: 20 }];
      wsDetailed['!cols'] = detailedCols;
      XLSX.utils.book_append_sheet(wb, wsDetailed, "Vendas Detalhadas");

      // Download
      const fileName = `relatorio-comercial-${activeTenantName.replace(/\s+/g, '-').toLowerCase()}-${new Date().toISOString().split('T')[0]}.xlsx`;
      XLSX.writeFile(wb, fileName);

    } catch (error) {
      console.error("Erro ao exportar Excel:", error);
      alert("Erro ao gerar relatório Excel.");
    } finally {
      setIsExporting(false);
    }
  };

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 768);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Faturamento do período: soma das vendas do mês (GET /leads?view=sales), não dos cards do quadro
  const totalRevenue = monthSales.reduce((sum, s) => sum + s.valor, 0);

  // Refs para rastrear mudanças e otimizar fetches
  const prevTenantId = useRef<string | null>(null);
  const prevMonth = useRef<number | null>(null);
  const prevYear = useRef<number | null>(null);

  const loadLeads = useCallback(async (statusListOrSilent: string[] | boolean = colunasRef.current.map(c => c.id), silentParam = false) => {
    if (!activeTenantId) return;
    // Leads e vendas só com ver, ou se a leitura das permissões falhou.
    if (carregandoAcessos || (!erroAcessos && !podeVer)) return;

    const statusList = Array.isArray(statusListOrSilent) ? statusListOrSilent : colunasRef.current.map(c => c.id);
    const silent = typeof statusListOrSilent === 'boolean' ? statusListOrSilent : silentParam;
    if (statusList.length === 0) return;

    if (!silent) setLoading(true);

    // Faturamento: busca independente do quadro — uma falha aqui não derruba as colunas (RF-11)
    const requestId = ++salesRequestId.current;
    const month = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}`;
    LeadService.listSalesByMonth(month, activeTenantId)
      .then((sales) => {
        if (requestId !== salesRequestId.current) return;
        setMonthSales(sales || []);
        setSalesError(false);
      })
      .catch((err) => {
        console.error(err);
        if (requestId !== salesRequestId.current) return;
        setMonthSales([]);
        setSalesError(true);
      });

    try {
      // Perdido: data da perda é um instante real, então usa os limites locais do navegador.
      const start = new Date(selectedYear, selectedMonth, 1).toISOString();
      const end = new Date(selectedYear, selectedMonth + 1, 0, 23, 59, 59).toISOString();
      // Ganho: data da venda é um dia de calendário (meia-noite UTC), então usa limites UTC.
      const ganho = ganhoRange(selectedYear, selectedMonth);
      
      const results: any = {};
      await Promise.all(statusList.map(async (status) => {
        const isFiltered = status === "GANHO" || status === "PERDIDO";
        const range = status === "GANHO" ? { start: ganho.start, end: ganho.end } : { start, end };
        const data = await LeadService.list(
          status, 
          isFiltered ? range.start : undefined, 
          isFiltered ? range.end : undefined, 
          activeTenantId
        );
        results[status] = data || [];
      }));
      // "Agendados" pela consulta mais próxima, no estado (os índices do arrastar dependem disso).
      if (results.AGENDADO && agendamentoLigadoRef.current) results.AGENDADO = ordenarAgendados(results.AGENDADO);
      
      setBoardData((prev: any) => ({ ...prev, ...results }));
    } catch (err) { 
      console.error(err);
      if (!silent) setBoardData({});
    } finally { 
      if (!silent) setLoading(false); 
    }
  }, [activeTenantId, selectedYear, selectedMonth, carregandoAcessos, erroAcessos, podeVer]);

  useEffect(() => {
    if (erroFunil) setLoading(false);
  }, [erroFunil]);

  useEffect(() => {
    if (activeTenantId && !waitingForRequestedTenant && !carregandoAcessos && (podeVer || erroAcessos) && funil) {
      const tenantChanged = activeTenantId !== prevTenantId.current;
      const funilMudou = funil !== prevFunil.current;
      const dateChanged = selectedMonth !== prevMonth.current || selectedYear !== prevYear.current;

      if (tenantChanged || funilMudou) {
        loadLeads(funil.etapas.map((etapa) => etapa.id));
      } else if (dateChanged) {
        loadLeads(["GANHO", "PERDIDO"], true); // Recarrega apenas colunas filtradas
      }

      prevTenantId.current = activeTenantId;
      prevMonth.current = selectedMonth;
      prevYear.current = selectedYear;
      prevFunil.current = funil;
    }

    if (availableTenants.length > 0) {
      const found = availableTenants.find(t => t.id === activeTenantId);
      if (found) {
        // Sincroniza o nome na sessão global se houver divergência
        if (session && !emDemo && found.nome_negocio !== session.tenantName) {
          setSession({
            ...session,
            tenantId: activeTenantId,
            tenantName: found.nome_negocio
          });
        }
      }
    }
  }, [selectedMonth, selectedYear, activeTenantId, availableTenants, loadLeads, session, setSession, waitingForRequestedTenant, carregandoAcessos, erroAcessos, podeVer, funil]);

  const handleLogout = () => {
    logout();
    logoutFromHostedUI();
  };

  const handleCreateLead = async (data: LeadFormValues) => {
    try {
      await LeadService.create(data, activeTenantId);
      emitir("crm_demo_lead_criado");
      setIsModalOpen(false);
      createLeadForm.reset({ origem: origemPadrao });
      loadLeads();
    } catch (err) { alert(mensagemDeErro(err, "Falha ao criar lead")); }
  };

  const handleEditClick = (lead: any) => {
    if (interacoesLigadas) {
      setIsEditModalOpen(false);
      setFichaPedido({ aba: "dados", consulta: 0 });
      setFicha(lead);
      return;
    }
    setFicha(null);
    setEditingLeadId(lead.id);
    setEditingLeadSales(lead.sales || []);
    setEditingLeadStatus(lead.status);
    setEditingLeadSource(lead.source || "");
    
    editLeadForm.reset({
      nome: lead.nome,
      email: lead.email || "",
      telefone: lead.telefone,
      cpf: lead.cpf || "",
      data_nascimento: lead.data_nascimento || "",
      origem: lead.origem ?? "",
      anotacoes: lead.anotacoes || ""
    });
    
    setIsEditModalOpen(true);
  };

  // crm-google-agenda RF-27: /kanban?lead=<id> abre o lead no modal do cartão, depois de
  // carregar o quadro. Só procura nos leads já carregados do tenant ativo; não achou, nada.
  const leadPedido = searchParams.get("lead");
  const [leadPedidoTratado, setLeadPedidoTratado] = useState<string | null>(null);
  const abrirLeadRef = useRef(handleEditClick);
  abrirLeadRef.current = handleEditClick;
  useEffect(() => {
    if (!leadPedido || loading || leadPedidoTratado === leadPedido) return;
    setLeadPedidoTratado(leadPedido);
    const lead = (Object.values(boardData).flat() as any[]).find((l) => l?.id === leadPedido);
    if (lead) abrirLeadRef.current(lead);
  }, [leadPedido, loading, leadPedidoTratado, boardData]);

  // A flag chega depois do quadro: o ?lead= que abriu o modal passa para a gaveta.
  useEffect(() => {
    if (!interacoesLigadas || !isEditModalOpen || !editingLeadId) return;
    const lead = (Object.values(boardData).flat() as any[]).find((l) => l?.id === editingLeadId);
    if (!lead) return;
    setIsEditModalOpen(false);
    setFichaPedido({ aba: "dados", consulta: 0 });
    setFicha(lead);
  }, [interacoesLigadas, isEditModalOpen, editingLeadId, boardData]);

  const handleUpdateLead = async (data: LeadFormValues) => {
    if (!editingLeadId) return;
    try {
      await LeadService.update(editingLeadId, data, activeTenantId);
      setIsEditModalOpen(false);
      setEditingLeadId(null);
      loadLeads(true);
    } catch (err) { alert(mensagemDeErro(err, "Falha ao atualizar lead")); }
  };

  const handleDeleteLead = async () => {
    if (!editingLeadId || deleteConfirmationText.toLowerCase() !== "excluir") return;
    try {
      await LeadService.delete(editingLeadId, activeTenantId);
      setIsDeleteConfirmModalOpen(false);
      setIsEditModalOpen(false);
      setFicha(null);
      setEditingLeadId(null);
      setDeleteConfirmText("");
      loadLeads(true);
    } catch (err) { alert(mensagemDeErro(err, "Falha ao excluir lead")); }
  };

  const handleSearchCustomers = async (query: string) => {
    setCustomerSearchQuery(query);
    if (query.length < 2) {
      setFoundCustomers([]);
      return;
    }

    const normalize = (str: string) => 
      str?.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() || "";
    
    const normalizedQuery = normalize(query);

    // 1. Busca Local Otimizada (Abrangente e Case/Accent Insensitive)
    const localMatches = Object.values(boardData).flat().filter((lead: any) => {
      const nomeNorm = normalize(lead.nome);
      const emailNorm = normalize(lead.email);
      const telefone = lead.telefone || "";
      
      return nomeNorm.includes(normalizedQuery) || 
             emailNorm.includes(normalizedQuery) || 
             telefone.includes(query);
    });

    try {
      // 2. Busca Global via API
      const apiResults = await LeadService.searchCustomers(query, activeTenantId);
      
      // Mescla e remove duplicatas por ID
      const combined = [...localMatches, ...(apiResults || [])];
      const unique = Array.from(new Map(combined.map(item => [item.id, item])).values());
      
      setFoundCustomers(unique);
    } catch (err) { 
      console.error(err);
      setFoundCustomers(localMatches);
    }
  };

  const handleAddManualSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer || submittingSaleRef.current) return;
    submittingSaleRef.current = true;
    setIsSubmittingSale(true);
    try {
      const rawValue = unmaskCurrency(saleValueMasked);
      await LeadService.addSale(selectedCustomer.id, rawValue, saleDate, activeTenantId);
      emitir("crm_demo_venda_registrada");
      setIsNewSaleModalOpen(false);
      setSelectedCustomer(null);
      setSaleValueMasked("");
      setSaleDate(todayLocalISODate());
      loadLeads(true);
    } catch (err) {
      alert(mensagemDeErro(err, "Falha ao registrar venda"));
    } finally {
      submittingSaleRef.current = false;
      setIsSubmittingSale(false);
    }
  };

  const executeMove = async (draggableId: string, destinationId: string, { origemId, valor = 0, dataVenda, removerDaAgenda }: OpcoesDoMovimento) => {
    try {
      // remover_da_agenda só vai quando houve a pergunta do RF-26.
      if (removerDaAgenda === undefined) await LeadService.updateStatus(draggableId, destinationId, valor, dataVenda, activeTenantId);
      else await LeadService.updateStatus(draggableId, destinationId, valor, dataVenda, activeTenantId, removerDaAgenda);
      if (origemId !== destinationId) emitir("crm_demo_card_movido");
      // Sincroniza com o servidor para pegar dados atualizados
      loadLeads(true);
    } catch (err) {
      console.error(err);
      const resposta = (err as { response?: { status?: number; data?: { error?: string } } } | null)?.response;
      if (resposta?.status === 400 && resposta.data?.error === "status_invalido") {
        setColunaSumiu(true);
        recarregar();
        loadLeads();
        return;
      }
      alert(mensagemDeErro(err, "Falha ao salvar movimento no servidor. Sincronizando..."));
      loadLeads();
    }
  };

  const confirmSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingMove || submittingSaleRef.current) return;
    submittingSaleRef.current = true;
    setIsSubmittingSale(true);
    try {
      const rawValue = unmaskCurrency(saleValueMasked);
      await executeMove(pendingMove.draggableId, pendingMove.destinationId, { origemId: pendingMove.sourceId, valor: rawValue, dataVenda: saleDate });
      setIsSaleModalOpen(false);
      setSaleValueMasked("");
      setSaleDate(todayLocalISODate());
      setPendingMove(null);
    } finally {
      submittingSaleRef.current = false;
      setIsSubmittingSale(false);
    }
  };

  const confirmBackwardsMove = async () => {
    if (!pendingMove) return;
    const destino = colunas.find((coluna) => coluna.id === pendingMove.destinationId);
    const lead = (boardData[pendingMove.destinationId] || []).find((item: { id?: string }) => item?.id === pendingMove.draggableId);
    const origem = pendingMove.sourceId;
    const id = pendingMove.draggableId;
    const destinoId = pendingMove.destinationId;
    setIsConfirmModalOpen(false);
    setPendingMove(null);
    if (atividadesLigadas && destino && lead?.id) {
      await seguirParaColuna({ id: lead.id }, origem, destino);
      return;
    }
    await executeMove(id, destinoId, { origemId: origem });
  };

  // A flag pode ligar depois da carga: a coluna passa a seguir a data.
  useEffect(() => {
    if (!agendamentoLigado) return;
    setBoardData((prev: any) => (prev.AGENDADO ? { ...prev, AGENDADO: ordenarAgendados(prev.AGENDADO) } : prev));
  }, [agendamentoLigado]);

  const chaveDosLeads = (Object.values(boardData).flat() as { id?: string }[])
    .map((lead) => lead?.id)
    .filter((id): id is string => Boolean(id))
    .toSorted()
    .join("\n");

  // Com a flag ligada, cada lead traz as suas atividades para o cartão e o filtro Hoje.
  useEffect(() => {
    const pedido = ++pedidoAtividades.current;
    if (!atividadesLigadas || !activeTenantId) {
      setAtividadesPorLead((atual) => (Object.keys(atual).length === 0 ? atual : {}));
      setErroAtividades((atual) => (atual ? null : atual));
      return;
    }
    if (!chaveDosLeads) {
      setAtividadesPorLead((atual) => (Object.keys(atual).length === 0 ? atual : {}));
      return;
    }
    let cancelado = false;
    const ids = chaveDosLeads.split("\n");
    Promise.all(ids.map(async (id) => {
      try {
        const pagina = await AtividadeService.listar(id, activeTenantId);
        return [id, pagina?.itens ?? []] as const;
      } catch (err) {
        console.error(err);
        return [id, null] as const;
      }
    })).then((pares) => {
      if (cancelado || pedido !== pedidoAtividades.current) return;
      const proximo: Record<string, Atividade[]> = {};
      let falhou = false;
      for (const [id, itens] of pares) {
        if (itens === null) falhou = true;
        else proximo[id] = itens;
      }
      setAtividadesPorLead(proximo);
      setErroAtividades(falhou ? "Não foi possível carregar as atividades." : null);
    });
    return () => {
      cancelado = true;
    };
  }, [atividadesLigadas, activeTenantId, chaveDosLeads, versaoAtividades]);

  // Mover: o horário atual só preenche o modal se ainda for futuro (blueprint §2.1).
  const abrirFichaNaAcao = (lead: { id: string }, destino: ColunaQuadro) => {
    setIsEditModalOpen(false);
    setFichaPedido((atual) => ({
      aba: destino.acao === "venda" ? "vendas" : "atividades",
      consulta: atual.consulta + 1,
      tipo: destino.acao === "venda" ? undefined : destino.acao,
    }));
    setFicha({ ...lead, status: destino.id });
  };

  const seguirParaColuna = async (lead: { id: string }, origem: string, destino: ColunaQuadro, removerDaAgenda?: boolean) => {
    if (!atividadesLigadas || destino.acao === "nenhuma") {
      await executeMove(lead.id, destino.id, { origemId: origem, removerDaAgenda });
      return;
    }
    if (destino.exigencia === "obrigatoria") {
      setMovimento({ leadId: lead.id, origem, destino: destino.id, acao: destino.acao, removerDaAgenda });
      abrirFichaNaAcao(lead, destino);
      return;
    }
    await executeMove(lead.id, destino.id, { origemId: origem, removerDaAgenda });
    abrirFichaNaAcao(lead, destino);
  };

  const abrirAgendamento = (lead: any, modo: "mover" | "alterar") => {
    const atual: string | undefined = lead?.agendado_em;
    const futuro = !!atual && Date.parse(atual) > Date.now();
    setErroAgendamento(null);
    setAgendamento({
      leadId: lead.id,
      nome: lead.nome,
      modo,
      valorInicial: modo === "alterar" ? atual : futuro ? atual : undefined,
      duracaoMin: lead.duracao_min,
      temEvento: lead.google_situacao === "ok",
    });
  };

  const confirmarAgendamento = async (iso: string, noGoogle?: AgendamentoNoGoogle) => {
    if (!agendamento || enviandoAgendamentoRef.current) return;
    enviandoAgendamentoRef.current = true;
    setEnviandoAgendamento(true);
    setErroAgendamento(null);
    setAvisoAgendaFalhou(false);
    try {
      const resposta = noGoogle
        ? await LeadService.agendar(agendamento.leadId, iso, activeTenantId, noGoogle)
        : await LeadService.agendar(agendamento.leadId, iso, activeTenantId);
      setAgendamento(null);
      // RF-24: o agendamento ficou no CRM; só o Google falhou.
      if (googleAgendaLigada && resposta?.google_agenda?.situacao === "falhou") setAvisoAgendaFalhou(true);
      loadLeads(true);
    } catch (err) {
      console.error(err);
      setErroAgendamento(mensagemDeErro(err, "Não foi possível salvar o horário. Tente de novo."));
    } finally {
      enviandoAgendamentoRef.current = false;
      setEnviandoAgendamento(false);
    }
  };

  // RF-26: a escolha vai no mesmo PUT que muda a coluna; fechar sem escolher cancela o movimento.
  const responderSaidaDaAgenda = async (remover: boolean) => {
    const saida = saidaDaAgenda;
    if (!saida) return;
    setSaidaDaAgenda(null);
    const destino = colunasRef.current.find((coluna) => coluna.id === saida.destinationId);
    const lead = (Object.values(boardData).flat() as { id?: string }[]).find((item) => item?.id === saida.draggableId);
    if (atividadesLigadas && destino && destino.acao !== "nenhuma" && lead?.id) {
      await seguirParaColuna(lead as { id: string }, saida.sourceId, destino, remover);
      return;
    }
    await executeMove(saida.draggableId, saida.destinationId, { origemId: saida.sourceId, removerDaAgenda: remover });
  };
  const fecharSaidaDaAgenda = () => {
    setSaidaDaAgenda(null);
    loadLeads(true);
  };
  const fecharSaidaDaAgendaRef = useRef(fecharSaidaDaAgenda);
  fecharSaidaDaAgendaRef.current = fecharSaidaDaAgenda;
  useEffect(() => {
    if (!saidaDaAgenda) return;
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === "Escape") fecharSaidaDaAgendaRef.current();
    };
    document.addEventListener("keydown", aoTeclar);
    return () => document.removeEventListener("keydown", aoTeclar);
  }, [saidaDaAgenda]);

  // RF-25: "Tentar de novo" chama o RF-16; ok troca o texto pelo link.
  const tentarDeNovoNaAgenda = async (leadId: string) => {
    if (!activeTenantId || tentandoNaAgenda[leadId]) return;
    setTentandoNaAgenda((atual) => ({ ...atual, [leadId]: true }));
    setErroNaAgenda((atual) => ({ ...atual, [leadId]: false }));
    try {
      const resultado = await GoogleAgendaService.tentarDeNovo(activeTenantId, leadId);
      if (resultado?.situacao === "ok") {
        setBoardData((prev: any) => ({
          ...prev,
          AGENDADO: (prev.AGENDADO || []).map((l: any) => (l.id === leadId ? { ...l, google_situacao: "ok", google_evento_link: resultado.link } : l)),
        }));
      } else {
        setErroNaAgenda((atual) => ({ ...atual, [leadId]: true }));
      }
    } catch (err) {
      console.error(err);
      setErroNaAgenda((atual) => ({ ...atual, [leadId]: true }));
    } finally {
      setTentandoNaAgenda((atual) => ({ ...atual, [leadId]: false }));
    }
  };

  // Sem data, o cartão não entra em "Agendados" (O1): cancelar o modo mover devolve o quadro.
  const cancelarAgendamento = () => {
    const modo = agendamento?.modo;
    setAgendamento(null);
    setErroAgendamento(null);
    if (modo === "mover") loadLeads(true);
  };

  const entrarNaEdicao = () => {
    if (!funil) return;
    setRascunho(iniciar(funil));
    setErroEditor(null);
    setFocoChave(null);
    setEditando(true);
  };
  const cancelarEdicao = () => {
    setEditando(false);
    setRascunho(null);
    setErroEditor(null);
    setFocoChave(null);
  };
  const adicionarColuna = () => {
    if (!rascunho) return;
    const proximo = adicionar(rascunho);
    const nova = proximo.etapas.find((etapa) => !rascunho.etapas.some((atual) => atual.chave === etapa.chave));
    setFocoChave(nova?.chave ?? null);
    setRascunho(proximo);
  };
  const salvarFunil = async () => {
    if (!rascunho || !activeTenantId || gravandoFunil.current) return;
    gravandoFunil.current = true;
    setSalvandoFunil(true);
    setErroEditor(null);
    try {
      const salvo = await FunilService.salvar(rascunho.versao, paraPedido(rascunho), activeTenantId);
      emitir("crm_demo_funil_salvo");
      substituir(salvo);
      setEditando(false);
      setRascunho(null);
      setErroEditor(null);
      setFocoChave(null);
    } catch (err) {
      console.error(err);
      const nomesPorId = new Map((funil?.etapas ?? []).map((etapa) => [etapa.id, etapa.nome]));
      setErroEditor(mensagemDeErroDoFunil(err, nomesPorId));
    } finally {
      gravandoFunil.current = false;
      setSalvandoFunil(false);
    }
  };
  const recarregarConflito = () => {
    recarregar();
    cancelarEdicao();
  };

  const onDragEnd = async (result: any) => {
    if (result?.type === "COLUMN") {
      if (!editando || !rascunho || !result.destination) return;
      setRascunho(mover(rascunho, result.source.index, result.destination.index));
      return;
    }
    if (editando) return;
    if (!podeEditar) return;
    const { source, destination, draggableId } = result;
    
    // Se não mudou de lugar, não faz nada
    if (!destination || (source.droppableId === destination.droppableId && source.index === destination.index)) return;

    // "Agendados" é ordenado pela data: reordenar à mão não grava nada.
    if (agendamentoLigado && source.droppableId === "AGENDADO" && destination.droppableId === "AGENDADO") return;

    // 1. ATUALIZAÇÃO OTIMISTA IMEDIATA (Evita o card pular de volta)
    const newBoardData = { ...boardData };
    const sourceLeads = Array.from(boardData[source.droppableId] || []);
    const destLeads = Array.from(boardData[destination.droppableId] || []);
    const fromIndex = sourceLeads.findIndex((lead: any) => lead?.id === draggableId);
    const [movedLead] = sourceLeads.splice(fromIndex >= 0 ? fromIndex : source.index, 1);
    if (movedLead) {
      const updatedLead = { ...movedLead, status: destination.droppableId };
      destLeads.splice(destination.index, 0, updatedLead);
      
      newBoardData[source.droppableId] = sourceLeads;
      newBoardData[destination.droppableId] = destLeads;
      setBoardData(newBoardData);
    }

    const sourceColDef = colunas.find(c => c.id === source.droppableId);
    const destColDef = colunas.find(c => c.id === destination.droppableId);

    // 2. LÓGICA DE MODAIS (Mantém o card no destino enquanto aguarda)
    // Sair de "Agendados" com evento (menos para "Ganho") pergunta antes (RF-26; substitui o "Mover para trás?").
    if (googleAgendaLigada && source.droppableId === "AGENDADO" && destination.droppableId !== "GANHO" && (movedLead as any)?.google_situacao === "ok") {
      setSaidaDaAgenda({ draggableId, destinationId: destination.droppableId, sourceId: source.droppableId });
      return;
    }
    // "Agendados" pede data e hora, de qualquer coluna (substitui o "Mover para trás?").
    // Com crm-atividades, mover para a coluna de papel agendado não abre este modal.
    if (agendamentoLigado && !atividadesLigadas && destination.droppableId === "AGENDADO") {
      if (movedLead) abrirAgendamento(movedLead, "mover");
      return;
    }

    if (!atividadesLigadas && destination.droppableId === "GANHO") {
      setPendingMove({ draggableId, sourceId: source.droppableId, destinationId: destination.droppableId, sourceIndex: source.index, destinationIndex: destination.index });
      setIsSaleModalOpen(true);
      return;
    }

    if (destColDef && sourceColDef && destColDef.order < sourceColDef.order) {
      setPendingMove({ draggableId, sourceId: source.droppableId, destinationId: destination.droppableId, sourceIndex: source.index, destinationIndex: destination.index });
      setIsConfirmModalOpen(true);
      return;
    }

    const idDoMovido = (movedLead as { id?: string } | undefined)?.id;
    if (atividadesLigadas && destColDef && idDoMovido) {
      await seguirParaColuna({ id: idDoMovido }, source.droppableId, destColDef);
      return;
    }

    await executeMove(draggableId, destination.droppableId, { origemId: source.droppableId });
  };

  const abrirAdiar = (lead: { id: string }) => {
    setErroAdiar(null);
    setAdiarAlvo({ id: lead.id });
  };

  const confirmarAdiar = async (pedido: PedidoDeAdiar) => {
    if (!adiarAlvo || enviandoAdiarRef.current) return;
    const leadId = adiarAlvo.id;
    enviandoAdiarRef.current = true;
    setEnviandoAdiar(true);
    setErroAdiar(null);
    try {
      const criada = await LeadService.adiar(leadId, activeTenantId || undefined, pedido);
      setAtividadesPorLead((atual) => {
        const itens = atual[leadId] ?? [];
        const restantes = itens.filter((item) => item.id !== criada.id && !(item.tipo === "retomar" && item.situacao === "pendente"));
        return { ...atual, [leadId]: [criada, ...restantes] };
      });
      setAdiarAlvo(null);
    } catch (err) {
      console.error(err);
      setErroAdiar(mensagemDoAdiar(err));
    } finally {
      enviandoAdiarRef.current = false;
      setEnviandoAdiar(false);
    }
  };

  const retomarAgora = async (leadId: string, atividadeId: string) => {
    if (retomandoRef.current) return;
    retomandoRef.current = true;
    setRetomandoId(atividadeId);
    setErroRetomar(null);
    try {
      const atualizada = await AtividadeService.concluir(leadId, atividadeId, activeTenantId || undefined);
      setAtividadesPorLead((atual) => ({
        ...atual,
        [leadId]: (atual[leadId] ?? []).map((item) => (item.id === atividadeId ? atualizada : item)),
      }));
    } catch (err) {
      console.error(err);
      setErroRetomar("Não foi possível retomar. Tente de novo.");
    } finally {
      retomandoRef.current = false;
      setRetomandoId(null);
    }
  };

  const agoraQuadro = new Date();
  const leadEstaAdiado = (lead: { id: string }) => retomarPendenteNoFuturo(atividadesPorLead[lead.id], agoraQuadro) !== null;
  const quantidadeAdiados = adiarLigado
    ? (Object.values(boardData).flat() as { id?: string }[]).filter((lead) => lead?.id && leadEstaAdiado({ id: lead.id })).length
    : 0;
  const leadsDaColuna = (col: ColunaQuadro) => {
    const todos = boardData[col.id] || [];
    if (editando) return todos;
    const base = adiarLigado && soAdiados
      ? todos.filter((lead: { id: string }) => leadEstaAdiado(lead))
      : adiarLigado
        ? todos.filter((lead: { id: string }) => !leadEstaAdiado(lead))
        : todos;
    if (!atividadesLigadas || !soHoje) return base;
    if (col.papel === "ganho" || col.papel === "perdido") return [];
    return base.filter((lead: any) => temPendenteHoje(atividadesPorLead[lead.id], agoraQuadro));
  };

  return (
    <div className="h-screen flex flex-col bg-gray-50 text-gray-900 font-sans overflow-hidden">
      <Navbar 
        onRefresh={() => loadLeads()}
        onNewLead={pode("crm.lead.criar") ? () => setIsModalOpen(true) : undefined}
        onNewSale={podeEditar ? () => setIsNewSaleModalOpen(true) : undefined}
        onEditarFunil={podeEditarFunil && funil && !erroFunil && !editando ? entrarNaEdicao : undefined}
        antesDeAtualizar={
          <FiltroDoQuadro
            hoje={atividadesLigadas ? soHoje : null}
            adiados={adiarLigado ? soAdiados : null}
            quantidadeAdiados={quantidadeAdiados}
            onHoje={() => setSoHoje((atual) => !atual)}
            onAdiados={() => setSoAdiados((atual) => !atual)}
          />
        }
      >
        <div className="hidden md:flex items-center gap-3">

          <div className="flex items-center bg-gray-100 rounded-lg p-1">
            <Calendar size={14} className="text-gray-400 ml-2" />
            <select value={selectedMonth} onChange={(e) => setSelectedMonth(parseInt(e.target.value))} className="bg-transparent border-none text-xs font-bold text-gray-700 p-2 cursor-pointer">
              {["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"].map((m, i) => <option key={i} value={i}>{m}</option>)}
            </select>
            <select value={selectedYear} onChange={(e) => setSelectedYear(parseInt(e.target.value))} className="bg-transparent border-none text-xs font-bold text-gray-700 p-2 cursor-pointer">
              {[2025, 2026, 2027].map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-2 bg-green-50 border border-green-100 px-3 py-2 rounded-lg ml-2">
            <span className="text-[10px] font-bold text-green-700 uppercase">Faturamento</span>
            <span className="text-sm font-black text-green-700 font-mono">{salesError ? "Indisponível" : showRevenue ? formatCurrency(totalRevenue) : "R$ ••••••"}</span>
            <button onClick={() => setShowRevenue(!showRevenue)} className="text-green-600">{showRevenue ? <EyeOff size={14} /> : <Eye size={14} />}</button>
          </div>

          <button 
            onClick={handleExportSales}
            disabled={isExporting}
            className="flex items-center gap-2 bg-white border border-gray-200 px-4 py-2 rounded-lg text-xs font-bold text-gray-700 hover:bg-gray-50 transition-all shadow-sm active:scale-95 disabled:opacity-50"
            title="Exportar Relatório de Vendas (CSV)"
          >
            <TrendingUp size={14} className={isExporting ? "animate-pulse text-brand-blue" : "text-gray-400"} />
            {isExporting ? "Exportando..." : "Exportar Relatório"}
          </button>
        </div>

        {/* Mobile Revenue (Line 1) */}
        <div className="flex md:hidden items-center gap-2">
          <div className="flex items-center gap-2 bg-green-50 border border-green-100 px-2.5 py-1.5 rounded-xl shadow-sm">
            <span className="text-[10px] font-black text-green-700 font-mono">
              {salesError ? "Indisponível" : showRevenue ? formatCurrency(totalRevenue) : "R$ •••"}
            </span>
            <button 
              onClick={() => setShowRevenue(!showRevenue)} 
              className="text-green-600 p-0.5 active:scale-95 transition-transform"
            >
              {showRevenue ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          <button 
            onClick={handleExportSales}
            disabled={isExporting}
            className="p-2 bg-white border border-gray-200 rounded-xl shadow-sm active:scale-90 transition-all text-gray-500"
          >
            <TrendingUp size={16} className={isExporting ? "animate-pulse text-brand-blue" : ""} />
          </button>
        </div>
      </Navbar>

      {/* Mobile Filter Bar (Line 2) */}
      <div className="flex md:hidden items-center justify-between bg-white border-b border-gray-100 p-3 shadow-sm z-10">
        <div className="flex items-center bg-gray-50 rounded-xl p-1 border border-gray-100">
          <Calendar size={14} className="text-gray-400 ml-2" />
          <select value={selectedMonth} onChange={(e) => setSelectedMonth(parseInt(e.target.value))} className="bg-transparent border-none text-xs font-bold text-gray-700 p-1.5 cursor-pointer outline-none">
            {["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"].map((m, i) => <option key={i} value={i}>{m}</option>)}
          </select>
          <select value={selectedYear} onChange={(e) => setSelectedYear(parseInt(e.target.value))} className="bg-transparent border-none text-xs font-bold text-gray-700 p-1.5 cursor-pointer outline-none">
            {[2025, 2026, 2027].map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>

      <main className="flex-1 p-4 md:p-6 min-h-0 relative">
        {!carregandoAcessos && !erroAcessos && !podeVer ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-3 px-6">
            <h1 className="text-lg font-bold text-gray-800">Você não tem acesso ao CRM nesta empresa</h1>
            <a href={process.env.NEXT_PUBLIC_CUSTOMERS_URL || "https://customer.unumpeople.com.br"} className="text-sm font-bold text-brand-blue underline">
              Abrir o Portal do Cliente
            </a>
          </div>
        ) : (
        <>
        {erroAcessos && (
          <p role="alert" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
            Não foi possível carregar suas permissões nesta empresa.
          </p>
        )}
        {erroAtividades && (
          <p role="alert" className="mx-4 md:mx-0 mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
            {erroAtividades}
          </p>
        )}
        {erroRetomar && (
          <p role="alert" className="mx-4 md:mx-0 mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
            {erroRetomar}
          </p>
        )}
        {avisoAgendaFalhou && (
          <div role="alert" className="mb-4 mx-4 md:mx-0 flex items-start justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
            <p>Agendado no CRM, mas não foi possível pôr na sua agenda.</p>
            <button type="button" onClick={() => setAvisoAgendaFalhou(false)} aria-label="Fechar aviso" className="shrink-0">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
        {/* Overlay de Loading Moderno (Cobrindo todo o viewport) */}
        {loading && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-white/30 backdrop-blur-[1.5px] transition-all duration-300 text-gray-900">
            <div className="bg-white p-6 rounded-2xl shadow-2xl border border-gray-100 flex flex-col items-center gap-3 animate-in fade-in zoom-in duration-300">
              <div className="relative flex items-center justify-center">
                <RefreshCw className="animate-spin text-brand-blue" size={42} />
                <div className="absolute inset-0 animate-ping rounded-full border-4 border-primary-100 opacity-20"></div>
              </div>
              <div className="text-center">
                <p className="text-sm font-black text-gray-800 uppercase tracking-tighter">Sincronizando</p>
                <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest">Aguarde um instante</p>
              </div>
            </div>
          </div>
        )}

        {podeEditarFunil && funil && !erroFunil && editando && (
            <BarraDoEditor
              erro={erroEditor}
              salvando={salvandoFunil}
              onSalvar={salvarFunil}
              onCancelar={cancelarEdicao}
              onRecarregar={recarregarConflito}
            />
        )}
        {colunaSumiu && (
          <div role="alert" className="mx-4 md:mx-0 mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
            Esta coluna não existe mais. Recarregue o quadro.
          </div>
        )}
        {erroFunil ? (
          <div role="alert" className="mx-4 md:mx-0 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
            <p>Não foi possível carregar as colunas do quadro.</p>
            <button type="button" onClick={() => recarregar()} className="mt-3 rounded-lg bg-white px-3 py-2 text-sm font-bold text-red-800 border border-red-200">
              Tentar de novo
            </button>
          </div>
        ) : (
        <>
        <DragDropContext onDragEnd={onDragEnd}>
          <FaixaDoFunil editando={editando}>
            {colunas.map((col, indice) => (
              <Fragment key={col.chave}>
              <ColunaArrastavel editando={editando} chave={col.chave} indice={indice} arrastavel={col.movivel && !isMobile}>
              <div role="region" aria-label={col.title} className="w-[85vw] md:w-72 h-full flex flex-col bg-gray-200/50 rounded-lg p-3 max-h-full flex-shrink-0 snap-center border border-gray-200/50 md:border-transparent shadow-sm md:shadow-none">
                {editando ? (
                  <div className="mb-4 flex flex-col gap-2">
                    {col.movivel && (
                      <SetasDaColuna
                        podeEsquerda={colunas[indice - 1]?.papel !== "novo"}
                        podeDireita={colunas[indice + 1]?.papel !== "ganho"}
                        onEsquerda={() => rascunho && setRascunho(moverParaEsquerda(rascunho, col.chave))}
                        onDireita={() => rascunho && setRascunho(moverParaDireita(rascunho, col.chave))}
                      />
                    )}
                    <NomeDaColuna nome={col.title} focar={col.chave === focoChave} onRenomear={(nome) => rascunho && setRascunho(renomear(rascunho, col.chave, nome))} />
                    <SeletorDaAcao
                      nome={col.title}
                      acao={col.acao}
                      exigencia={col.exigencia}
                      onMudar={(acao, exigencia) => rascunho && setRascunho(definirAcao(rascunho, col.chave, acao, exigencia))}
                    />
                    {col.removivel && (
                      <BotaoRemover quantidade={boardData[col.id]?.length || 0} onRemover={() => rascunho && setRascunho(remover(rascunho, col.chave))} />
                    )}
                  </div>
                ) : (
                <h2 className="font-bold text-gray-700 mb-4 px-1 flex justify-between items-center uppercase text-[10px] tracking-widest shrink-0">
                  {col.title} <span className="bg-gray-300 text-[10px] py-0.5 px-2 rounded-full">{leadsDaColuna(col).length}</span>
                </h2>
                )}
                <Droppable droppableId={col.id}>
                  {(provided) => (
                    <div {...provided.droppableProps} ref={provided.innerRef} className="flex-1 overflow-y-auto custom-scrollbar pr-1">
                      {leadsDaColuna(col).map((lead: any, index: number) => {
                        const monthSales = lead.sales?.filter((s: any) => {
                          const d = parseSafeDate(s.data);
                          return d.getMonth() === selectedMonth && d.getFullYear() === selectedYear;
                        }) || [];
                        const monthTotal = monthSales.reduce((sum: number, s: any) => sum + s.valor, 0);
                        const totalLtv = lead.sales?.reduce((sum: number, s: any) => sum + s.valor, 0) || 0;
                        
                        return (
                          <Draggable key={lead.id} draggableId={lead.id} index={index} isDragDisabled={!podeEditar || editando}>
                            {(provided) => {
                              // Tenta encontrar a data de atualização mais recente
                              const lastUpdateDate = lead.updated_at || lead.updatedAt || lead.created_at || lead.createdAt;
                              // Flag desligada: a inatividade ignora agendado_em, como antes da feature.
                              const status = getInactivityStatus(
                                agendamentoLigado ? lead : { ...lead, agendado_em: undefined },
                                col.id,
                                col.papel,
                                atividadesLigadas && temPendenteNoFuturo(atividadesPorLead[lead.id], agoraQuadro),
                              );
                              
                              return (
                                <div ref={provided.innerRef} {...provided.draggableProps} {...provided.dragHandleProps} className="bg-white rounded shadow-sm mb-3 hover:shadow-md group relative transition-all w-full overflow-hidden border border-gray-100">
                                  {/* Indicador de Inatividade (Linha Lateral) */}
                                  <div className="absolute left-0 top-0 bottom-0 w-1.5 z-10 group/indicator cursor-help">
                                    <div className={`absolute inset-0 ${status.color} ${status.animate ? 'animate-pulse' : ''}`} />
                                    {status.showTooltip && (
                                      <div className="absolute left-3 top-2 w-48 opacity-0 group-hover/indicator:opacity-100 pointer-events-none transition-all duration-200 z-[60] translate-x-1 group-hover/indicator:translate-x-0">
                                        <div className="bg-gray-900/95 text-white text-[10px] p-2.5 rounded-xl shadow-2xl border border-gray-700 backdrop-blur-md ring-1 ring-white/10">
                                          <p className="font-medium leading-relaxed">{status.message}</p>
                                          <div className="absolute left-[-4px] top-3 w-2 h-2 bg-gray-900 rotate-45 border-l border-b border-gray-700"></div>
                                        </div>
                                      </div>
                                    )}
                                  </div>

                                  <div className="p-4 pl-5">
                                    {!editando && !carregandoAcessos && !erroAcessos && podeVer && (
                                    <div className="absolute top-2 right-2 flex gap-1">
                                      <button 
                                        onClick={() => { emitir("crm_demo_ficha_aberta"); handleEditClick(lead); }}
                                        aria-label={podeEditar ? "Editar lead" : "Ver lead"}
                                        className="p-1.5 text-gray-400 hover:text-brand-blue md:opacity-0 md:group-hover:opacity-100 transition-all bg-gray-50 md:bg-transparent rounded-md active:bg-gray-100"
                                      >
                                        <Edit2 size={14} />
                                      </button>
                                      {podeEditar && (
                                      <button 
                                        onClick={() => { setQuickMoveLead(lead); setIsQuickMoveModalOpen(true); }} 
                                        aria-label="Mover lead"
                                        className="md:hidden p-1.5 text-brand-blue bg-primary-50 rounded-md active:bg-primary-100 transition-colors"
                                      >
                                        <ArrowRightLeft size={14} />
                                      </button>
                                      )}
                                    </div>
                                    )}
                                    <div className="font-bold text-gray-900 group-hover:text-brand-blue transition-colors truncate pr-16" title={lead.nome}>{lead.nome}</div>
                                    
                                    <div className="flex items-center justify-between mt-1 gap-2">
                                      <div className="text-xs text-gray-500 truncate flex-1">{lead.telefone}</div>
                                      <div className="flex gap-1">
                                        {lead.telefone && (
                                          <a 
                                            href={`https://wa.me/${lead.telefone.replace(/\D/g, "")}`} 
                                            target="_blank" 
                                            rel="noopener noreferrer"
                                            className="p-1 text-green-600 hover:bg-green-50 rounded transition-colors"
                                            title="WhatsApp"
                                            onClick={(e) => e.stopPropagation()}
                                          >
                                            <MessageCircle size={14} />
                                          </a>
                                        )}
                                        {lead.email && (
                                          <a 
                                            href={`mailto:${lead.email}`}
                                            className="p-1 text-blue-600 hover:bg-blue-50 rounded transition-colors"
                                            title="E-mail"
                                            onClick={(e) => e.stopPropagation()}
                                          >
                                            <Mail size={14} />
                                          </a>
                                        )}
                                      </div>
                                    </div>

                                    {atividadesLigadas && (() => {
                                      const proxima = proximaPendente<Atividade>(atividadesPorLead[lead.id]);
                                      const rotulo = proxima ? rotuloDaAtividade(proxima.tipo) : "";
                                      const quando = proxima && !Number.isNaN(Date.parse(proxima.vence_em)) ? formatarAgendamento(proxima.vence_em) : proxima?.vence_em;
                                      return (
                                        <div className="mt-2 flex flex-col gap-1">
                                          {proxima && (
                                            <article aria-label={`Próxima atividade: ${rotulo}`} className="text-xs text-brand-blue">
                                              <p className="font-bold">{rotulo} {quando}</p>
                                              {proxima.descricao ? <p className="font-medium text-gray-600">{proxima.descricao}</p> : null}
                                            </article>
                                          )}
                                          {adiarLigado && podeEditar && col.papel !== "ganho" && (
                                            <button
                                              type="button"
                                              onClick={(e) => { e.stopPropagation(); abrirAdiar(lead); }}
                                              className="text-left text-[11px] font-bold text-brand-blue hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                                            >
                                              Adiar
                                            </button>
                                          )}
                                          {adiarLigado && podeEditar && (() => {
                                            const retomar = retomarPendenteNoFuturo<Atividade>(atividadesPorLead[lead.id], agoraQuadro);
                                            if (!retomar) return null;
                                            return (
                                              <button
                                                type="button"
                                                onClick={(e) => { e.stopPropagation(); retomarAgora(lead.id, retomar.id); }}
                                                disabled={retomandoId === retomar.id}
                                                className="text-left text-[11px] font-bold text-brand-blue hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue disabled:opacity-50"
                                              >
                                                Retomar agora
                                              </button>
                                            );
                                          })()}
                                        </div>
                                      );
                                    })()}

                                    {/* Agendamento: só na coluna "Agendados" (blueprint §3). Some quando crm-atividades liga. */}
                                    {agendamentoLigado && !atividadesLigadas && col.id === "AGENDADO" && (() => {
                                      const agendadoEm: string | undefined = lead.agendado_em;
                                      const futuro = !!agendadoEm && Date.parse(agendadoEm) > Date.now();
                                      // Lembrete por WhatsApp (O7): só agendamento futuro e telefone utilizável; nada de anotações.
                                      const lembrete = futuro && agendadoEm
                                        ? linkDeLembrete(lead.telefone || "", mensagemDeLembrete({ nome: lead.nome || "", negocio: activeTenantName || "", iso: agendadoEm }))
                                        : null;
                                      return (
                                        <div className="mt-2 flex flex-col gap-1">
                                          {agendadoEm ? (
                                            <p id={`agendamento-${lead.id}`} className="text-xs font-bold tracking-tight text-brand-blue flex items-center gap-0.5">
                                              <Calendar size={12} className="shrink-0" aria-hidden="true" />{`Agendado para ${formatarAgendamento(agendadoEm)}`}
                                            </p>
                                          ) : (
                                            <p className="text-xs text-gray-500">Sem horário marcado</p>
                                          )}
                                          {googleAgendaLigada && lead.google_situacao === "ok" && lead.google_evento_link && (
                                            <a
                                              href={lead.google_evento_link}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              onClick={(e) => e.stopPropagation()}
                                              className="text-[11px] font-bold text-brand-blue hover:underline flex items-center gap-1"
                                            >
                                              <ExternalLink size={12} className="shrink-0" aria-hidden="true" />Na sua agenda
                                            </a>
                                          )}
                                          {googleAgendaLigada && lead.google_situacao === "falhou" && (
                                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                                              <span className="font-bold text-amber-800">Não foi para a agenda</span>
                                              {podeEditar && (
                                                <button
                                                  type="button"
                                                  onClick={(e) => { e.stopPropagation(); tentarDeNovoNaAgenda(lead.id); }}
                                                  disabled={!!tentandoNaAgenda[lead.id]}
                                                  aria-busy={tentandoNaAgenda[lead.id] ? "true" : undefined}
                                                  className="font-bold text-brand-blue hover:underline disabled:opacity-50"
                                                >
                                                  Tentar de novo
                                                </button>
                                              )}
                                              {erroNaAgenda[lead.id] && (
                                                <p role="alert" className="w-full text-red-600">Não foi possível pôr na sua agenda. Tente de novo mais tarde.</p>
                                              )}
                                            </div>
                                          )}
                                          {agendadoEm && !futuro && (
                                            <p role="status" className="bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold rounded px-2 py-1 flex items-start gap-1">
                                              <AlertTriangle size={12} className="shrink-0 mt-px" aria-hidden="true" />O horário passou: registre o que aconteceu.
                                            </p>
                                          )}
                                          {(podeEditar || lembrete) && (
                                            <div className="flex flex-wrap gap-x-3 gap-y-1">
                                              {podeEditar && (
                                              <button
                                                type="button"
                                                onClick={(e) => { e.stopPropagation(); abrirAgendamento(lead, "alterar"); }}
                                                className="text-[11px] font-bold text-brand-blue hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                                              >
                                                {agendadoEm ? "Alterar horário" : "Marcar horário"}
                                              </button>
                                              )}
                                              {lembrete && (
                                                <a
                                                  href={lembrete}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  aria-describedby={`agendamento-${lead.id}`}
                                                  onClick={(e) => e.stopPropagation()}
                                                  className="text-[11px] font-bold text-green-700 hover:bg-green-50 rounded flex items-center gap-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-700"
                                                >
                                                  <MessageCircle size={12} className="shrink-0" aria-hidden="true" />Lembrar pelo WhatsApp
                                                </a>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })()}

                                    {monthTotal > 0 && (
                                      <div className="text-xs font-black text-green-600 mt-2">
                                        {formatCurrency(monthTotal)}
                                      </div>
                                    )}

                                    {totalLtv > monthTotal && (
                                      <div className="text-[9px] text-brand-purple font-bold uppercase mt-1">
                                        LTV: {formatCurrency(totalLtv)}
                                      </div>
                                    )}

                                    <div className="flex flex-col gap-1 mt-2">
                                      {lead.origem && (
                                        <div className="text-[10px] text-gray-400 italic flex items-center gap-1 truncate">
                                          <Tag size={10} className="shrink-0" /> <span className="truncate">{lead.origem}</span>
                                        </div>
                                      )}
                                      <div className="text-[9px] text-gray-400 flex items-center gap-1">
                                        <Clock size={9} className="shrink-0" /> 
                                        <span>Atualizado em {new Date(lastUpdateDate || new Date()).toLocaleDateString('pt-BR')}</span>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              );
                            }}
                          </Draggable>
                        );
                      })}
                      {provided.placeholder}
                    </div>
                  )}
                </Droppable>
              </div>
              </ColunaArrastavel>
              {editando && colunas[indice + 1]?.papel === "ganho" && (
                <BotaoAdicionar pode={!!rascunho && podeAdicionar(rascunho)} onAdicionar={adicionarColuna} />
              )}
              </Fragment>
            ))}
          </FaixaDoFunil>
        </DragDropContext>
        </>
        )}
        </>
        )}
      </main>

      {/* Modal Novo Lead */}
      <AnimatePresence>
        {isModalOpen && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsModalOpen(false)}
            className="fixed inset-0 bg-black/60 flex items-end md:items-center justify-center md:p-4 z-50 backdrop-blur-sm"
          >
            <motion.div 
              initial={isMobile ? { y: "100%" } : { scale: 0.9, opacity: 0 }}
              animate={isMobile ? { y: 0 } : { scale: 1, opacity: 1 }}
              exit={isMobile ? { y: "100%" } : { scale: 0.9, opacity: 0 }}
              transition={isMobile ? { type: "spring", damping: 25, stiffness: 300 } : { duration: 0.2 }}
              drag={isMobile ? "y" : false}
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={0.2}
              onDragEnd={(_, info) => {
                if (isMobile && info.offset.y > 150) {
                  setIsModalOpen(false);
                }
              }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-[32px] md:rounded-lg w-full max-w-md shadow-2xl text-gray-900 max-h-[95vh] flex flex-col overflow-hidden"
            >
              <div className="shrink-0 px-6 pt-6">
                <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-4 md:hidden" />
                <div className="flex justify-between items-center mb-6">
                  <h2 className="text-lg font-bold flex items-center gap-2 text-primary-700"><Plus size={20}/> Novo Lead Manual</h2>
                  <button onClick={() => setIsModalOpen(false)}><X size={20} /></button>
                </div>
              </div>

              <div className="overflow-y-auto flex-1 px-6 pb-6 custom-scrollbar">
                <form onSubmit={createLeadForm.handleSubmit(handleCreateLead)} className="space-y-4">
                  <Input 
                    label="Nome" 
                    {...createLeadForm.register("nome")}
                    error={createLeadForm.formState.errors.nome?.message}
                    placeholder="Nome do cliente"
                  />
                  <Input 
                    label="E-mail" 
                    type="email"
                    {...createLeadForm.register("email")}
                    error={createLeadForm.formState.errors.email?.message}
                    placeholder="email@exemplo.com"
                  />
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <Controller
                      control={createLeadForm.control}
                      name="cpf"
                      render={({ field }) => (
                        <CPFInput
                          label="CPF"
                          {...field}
                          error={createLeadForm.formState.errors.cpf?.message}
                          placeholder="000.000.000-00"
                        />
                      )}
                    />
                    <Input 
                      label="Data de Nascimento" 
                      type="date"
                      {...createLeadForm.register("data_nascimento")}
                      error={createLeadForm.formState.errors.data_nascimento?.message}
                    />
                  </div>
                  <Controller
                    control={createLeadForm.control}
                    name="telefone"
                    render={({ field }) => (
                      <PhoneInput
                        label="WhatsApp"
                        {...field}
                        error={createLeadForm.formState.errors.telefone?.message}
                        placeholder="(00) 00000-0000"
                      />
                    )}
                  />
                  <Controller
                    control={createLeadForm.control}
                    name="origem"
                    render={({ field }) => (
                      <CampoOrigem
                        id="novo-lead-origem"
                        valor={field.value ?? ""}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        travado={false}
                        podeEditar={podeEditar}
                        origens={origens}
                        tenantId={activeTenantId || ""}
                        classeDoRotulo="block text-sm font-bold text-gray-700 mb-1"
                      />
                    )}
                  />
                  {createLeadForm.formState.errors.origem && <p className="text-red-500 text-xs mt-1">{createLeadForm.formState.errors.origem.message}</p>}
                  <div>
                    <label className="block text-sm font-bold text-gray-700 mb-1">Anotações</label>
                    <textarea 
                      {...createLeadForm.register("anotacoes")}
                      className="w-full border p-2 rounded-md outline-none focus:ring-2 focus:ring-brand-blue min-h-[80px] text-sm"
                      placeholder="Observações iniciais..."
                    />
                    {createLeadForm.formState.errors.anotacoes && <p className="text-red-500 text-xs mt-1">{createLeadForm.formState.errors.anotacoes.message}</p>}
                  </div>
                  <button type="submit" className="w-full bg-brand-orange text-white p-3 rounded-md font-bold hover:brightness-110 shadow-lg transition-all mt-4">Criar Lead</button>
                </form>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Nova Venda (Busca de Clientes) */}
      <AnimatePresence>
        {isNewSaleModalOpen && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => {setIsNewSaleModalOpen(false); setSelectedCustomer(null);}}
            className="fixed inset-0 bg-black/60 flex items-end md:items-center justify-center md:p-4 z-50 backdrop-blur-sm text-gray-900"
          >
            <motion.div 
              initial={isMobile ? { y: "100%" } : { scale: 0.9, opacity: 0 }}
              animate={isMobile ? { y: 0 } : { scale: 1, opacity: 1 }}
              exit={isMobile ? { y: "100%" } : { scale: 0.9, opacity: 0 }}
              transition={isMobile ? { type: "spring", damping: 25, stiffness: 300 } : { duration: 0.2 }}
              drag={isMobile ? "y" : false}
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={0.2}
              onDragEnd={(_, info) => {
                if (isMobile && info.offset.y > 150) {
                  setIsNewSaleModalOpen(false);
                  setSelectedCustomer(null);
                }
              }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-[32px] md:rounded-lg w-full max-w-md shadow-2xl max-h-[95vh] flex flex-col overflow-hidden"
            >
              <div className="shrink-0 px-6 pt-6">
                <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-4 md:hidden" />
                <div className="flex justify-between items-center mb-6">
                  <h2 className="text-lg font-bold flex items-center gap-2 text-green-700"><TrendingUp size={20}/> Registrar Nova Venda</h2>
                  <button onClick={() => {setIsNewSaleModalOpen(false); setSelectedCustomer(null);}}><X size={20} /></button>
                </div>
              </div>

              <div className="overflow-y-auto flex-1 px-6 pb-6 custom-scrollbar">
                {!selectedCustomer ? (
                  <div className="space-y-4">
                    <div className="relative">
                      <Search className="absolute left-3 top-3 text-gray-400" size={18} />
                      <input type="text" placeholder="Pesquisar cliente por nome..." value={customerSearchQuery} onChange={(e) => handleSearchCustomers(e.target.value)} className="w-full border p-3 pl-10 rounded-md outline-none focus:ring-2 focus:ring-green-500" />
                    </div>
                    <div className="max-h-60 overflow-y-auto space-y-2 custom-scrollbar">
                      {foundCustomers.map(c => (
                        <button key={c.id} onClick={() => setSelectedCustomer(c)} className="w-full text-left p-3 hover:bg-green-50 rounded-md border border-transparent hover:border-green-100 flex justify-between items-center group transition-all">
                          <div className="flex flex-col">
                            <span className="font-bold text-gray-800">{c.nome}</span>
                            <span className="text-[10px] text-gray-500">{c.telefone} {c.status ? `• ${c.status}` : ''}</span>
                          </div>
                          <Plus size={14} className="text-green-500 opacity-0 group-hover:opacity-100" />
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleAddManualSale} className="space-y-4">
                    <div className="bg-green-50 p-4 rounded-md border border-green-100 flex justify-between items-center">
                      <div>
                        <p className="text-[10px] text-green-600 font-bold uppercase">Cliente selecionado</p>
                        <p className="font-bold text-green-900">{selectedCustomer.nome}</p>
                      </div>
                      <button type="button" onClick={() => setSelectedCustomer(null)} className="text-xs text-green-700 hover:underline font-bold">Trocar</button>
                    </div>
                    <div>
                      <label className="block text-sm font-bold text-gray-700 mb-2">Valor da Venda</label>
                      <div className="relative">
                        <span className="absolute left-4 top-4 text-2xl font-black text-green-600">R$</span>
                        <input type="text" required autoFocus value={saleValueMasked} onChange={(e) => setSaleValueMasked(maskCurrency(e.target.value))} className="w-full border p-4 pl-14 rounded-md outline-none focus:ring-2 focus:ring-green-500 text-3xl font-black text-gray-800" placeholder="0,00" />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="new-sale-date" className="block text-sm font-bold text-gray-700 mb-2">Data da Venda</label>
                      <input id="new-sale-date" type="date" required value={saleDate} onChange={(e) => setSaleDate(e.target.value)} className="w-full border p-3 rounded-md outline-none focus:ring-2 focus:ring-green-500 font-bold text-gray-700" />
                    </div>
                    <button type="submit" disabled={isSubmittingSale} className="w-full bg-green-600 text-white p-4 rounded-md font-bold hover:bg-green-700 shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed">Confirmar Venda</button>
                  </form>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isEditModalOpen && editingLeadId && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsEditModalOpen(false)}
            className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center md:p-4 z-50 text-gray-900"
          >
            <motion.div 
              initial={isMobile ? { y: "100%" } : { scale: 0.9, opacity: 0 }}
              animate={isMobile ? { y: 0 } : { scale: 1, opacity: 1 }}
              exit={isMobile ? { y: "100%" } : { scale: 0.9, opacity: 0 }}
              transition={isMobile ? { type: "spring", damping: 25, stiffness: 300 } : { duration: 0.2 }}
              drag={isMobile ? "y" : false}
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={0.2}
              onDragEnd={(_, info) => {
                if (isMobile && info.offset.y > 150) {
                  setIsEditModalOpen(false);
                }
              }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-[32px] md:rounded-lg w-full max-w-md shadow-xl max-h-[95vh] md:max-h-[90vh] flex flex-col overflow-hidden"
            >
              <div className="shrink-0 px-6 pt-6">
                <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-4 md:hidden" />
                <div className="flex justify-between items-center mb-6 border-b pb-4">
                  <h2 className="text-lg font-bold flex items-center gap-2"><Edit2 size={18} className="text-brand-blue" /> {podeEditar ? "Editar Lead" : "Detalhes do lead"}</h2>
                  <div className="flex items-center gap-2">
                    {pode("crm.lead.excluir") && (
                    <button 
                      type="button" 
                      onClick={() => setIsDeleteConfirmModalOpen(true)}
                      className="p-2 text-red-500 hover:bg-red-50 rounded-full transition-colors"
                      title="Excluir Lead"
                      aria-label="Excluir lead"
                    >
                      <Trash2 size={20} />
                    </button>
                    )}
                    <button onClick={() => setIsEditModalOpen(false)}><X size={20} /></button>
                  </div>
                </div>
              </div>

              <div className="overflow-y-auto flex-1 px-6 pb-6 custom-scrollbar">
                <form onSubmit={editLeadForm.handleSubmit(handleUpdateLead)} className="space-y-4">
                  <fieldset disabled={!podeEditar}>
                  <div className="grid grid-cols-1 gap-4">
                    <Input 
                      label="Nome"
                      {...editLeadForm.register("nome")}
                      error={editLeadForm.formState.errors.nome?.message}
                    />
                    <Input 
                      label="E-mail"
                      type="email"
                      {...editLeadForm.register("email")}
                      error={editLeadForm.formState.errors.email?.message}
                    />
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <Controller
                        control={editLeadForm.control}
                        name="cpf"
                        render={({ field }) => (
                          <CPFInput
                            label="CPF"
                            {...field}
                            error={editLeadForm.formState.errors.cpf?.message}
                            placeholder="000.000.000-00"
                          />
                        )}
                      />
                      <Input 
                        label="Data de Nascimento" 
                        type="date"
                        {...editLeadForm.register("data_nascimento")}
                        error={editLeadForm.formState.errors.data_nascimento?.message}
                      />
                    </div>
                    <Controller
                      control={editLeadForm.control}
                      name="telefone"
                      render={({ field }) => (
                        <PhoneInput
                          label="WhatsApp"
                          {...field}
                          error={editLeadForm.formState.errors.telefone?.message}
                          placeholder="(00) 00000-0000"
                        />
                      )}
                    />
                    <Controller
                      control={editLeadForm.control}
                      name="origem"
                      render={({ field }) => (
                        <CampoOrigem
                          id="editar-lead-origem"
                          valor={field.value ?? ""}
                          onChange={field.onChange}
                          onBlur={field.onBlur}
                          travado={editingLeadSource === "LANDING_PAGE"}
                          podeEditar={podeEditar}
                          origens={origens}
                          tenantId={activeTenantId || ""}
                          classeDoRotulo="text-xs font-bold text-gray-500 uppercase"
                        />
                      )}
                    />
                    {editLeadForm.formState.errors.origem && <p className="text-red-500 text-xs mt-1">{editLeadForm.formState.errors.origem.message}</p>}
                    <div>
                      <label className="text-xs font-bold text-gray-500 uppercase">Anotações</label>
                      <textarea 
                        {...editLeadForm.register("anotacoes")}
                        className="w-full border p-2 rounded-md outline-none focus:ring-2 focus:ring-brand-blue min-h-[100px] text-sm"
                        placeholder="Adicione observações sobre este lead..."
                      />
                      {editLeadForm.formState.errors.anotacoes && <p className="text-red-500 text-xs mt-1">{editLeadForm.formState.errors.anotacoes.message}</p>}
                    </div>
                  </div>
                  </fieldset>

                  <div className="mt-8 border-t pt-4">
                    <div className="flex justify-between items-center mb-4">
                      <h3 className="text-sm font-black text-gray-700 uppercase flex items-center gap-2"><DollarSign size={16} className="text-green-600" /> Vendas do mês</h3>
                      {podeEditar && editingLeadStatus === "GANHO" && (
                        <button 
                          type="button"
                          aria-label="Registrar venda"
                          onClick={() => {
                            // find lead in boardData to get current object for selection
                            const allLeads = Object.values(boardData).flat() as any[];
                            const lead = allLeads.find(l => l.id === editingLeadId);
                            if (lead) setSelectedCustomer(lead);
                            setIsNewSaleModalOpen(true);
                            setIsEditModalOpen(false);
                          }}
                          className="flex items-center gap-1 text-[11px] font-black bg-green-50 text-green-700 px-2.5 py-1 rounded border border-green-200 hover:bg-green-600 hover:text-white transition-all shadow-sm"
                        >
                          $ +
                        </button>
                      )}
                    </div>
                    <div className="space-y-2">
                      {editingLeadSales?.length > 0 ? editingLeadSales.map((s: LeadSale) => (
                        <div key={s.id} className="bg-gray-50 p-3 rounded-md border">
                          <div className="flex justify-between items-center">
                            <span className="text-xs font-bold text-gray-400">{parseSafeDate(s.data).toLocaleDateString('pt-BR')}</span>
                            <span className="font-black text-green-700">{formatCurrency(s.valor)}</span>
                          </div>
                          <StatusAdsDaVenda ads={s.ads} motivo={s.ads_motivo} />
                        </div>
                      )) : <p className="text-center text-xs text-gray-400 py-4 italic">Nenhuma venda registrada.</p>}
                    </div>
                  </div>

                  <div className="flex gap-3 mt-8">
                    <button type="button" onClick={() => setIsEditModalOpen(false)} className="flex-1 bg-gray-100 p-3 rounded-md font-bold">Cancelar</button>
                    {podeEditar && (
                    <button type="submit" className="flex-1 bg-brand-orange text-white p-3 rounded-md font-bold hover:brightness-110">Salvar Alterações</button>
                    )}
                  </div>
                </form>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modais de Movimentação (Simplificados) */}
      <AnimatePresence>
        {isSaleModalOpen && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => { setIsSaleModalOpen(false); setPendingMove(null); loadLeads(true); }}
            className="fixed inset-0 bg-black/60 flex items-end md:items-center justify-center md:p-4 z-50 text-gray-900"
          >
            <motion.div 
              initial={isMobile ? { y: "100%" } : { scale: 0.9, opacity: 0 }}
              animate={isMobile ? { y: 0 } : { scale: 1, opacity: 1 }}
              exit={isMobile ? { y: "100%" } : { scale: 0.9, opacity: 0 }}
              transition={isMobile ? { type: "spring", damping: 25, stiffness: 300 } : { duration: 0.2 }}
              drag={isMobile ? "y" : false}
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={0.2}
              onDragEnd={(_, info) => {
                if (isMobile && info.offset.y > 150) {
                  setIsSaleModalOpen(false);
                  setPendingMove(null);
                  loadLeads(true);
                }
              }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-[32px] md:rounded-lg w-full max-w-sm border-t-4 border-green-500 shadow-2xl max-h-[95vh] flex flex-col overflow-hidden"
            >
              <div className="shrink-0 px-6 pt-6">
                <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-4 md:hidden" />
                <h2 className="text-lg font-bold text-green-700 mb-4 flex items-center gap-2"><DollarSign size={20} /> Venda Concluída!</h2>
              </div>

              <div className="overflow-y-auto flex-1 px-6 pb-6 custom-scrollbar">
                <form onSubmit={confirmSale} className="space-y-4">
                  <div>
                    <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Valor da Venda</label>
                    <div className="relative">
                      <span className="absolute left-4 top-4 text-2xl font-black text-green-600">R$</span>
                      <input type="text" required autoFocus value={saleValueMasked} onChange={(e) => setSaleValueMasked(maskCurrency(e.target.value))} className="w-full border p-4 pl-14 rounded-md outline-none focus:ring-2 focus:ring-green-500 text-3xl font-black text-gray-800" placeholder="0,00" />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="move-sale-date" className="block text-xs font-bold text-gray-400 uppercase mb-1">Data da Venda</label>
                    <input id="move-sale-date" type="date" required value={saleDate} onChange={(e) => setSaleDate(e.target.value)} className="w-full border p-3 rounded-md outline-none focus:ring-2 focus:ring-green-500 font-bold text-gray-700" />
                  </div>
                  <button type="submit" disabled={isSubmittingSale} className="w-full bg-green-600 text-white p-4 rounded-md font-bold hover:bg-green-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed">Confirmar Venda</button>
                  <button type="button" onClick={() => { setIsSaleModalOpen(false); setPendingMove(null); loadLeads(true); }} className="w-full bg-gray-100 p-2 mt-2 rounded font-bold text-gray-500 text-xs">Cancelar movimento</button>
                </form>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isConfirmModalOpen && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => { setIsConfirmModalOpen(false); setPendingMove(null); loadLeads(true); }}
            className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center md:p-4 z-50 text-gray-900"
          >
            <motion.div 
              initial={isMobile ? { y: "100%" } : { scale: 0.9, opacity: 0 }}
              animate={isMobile ? { y: 0 } : { scale: 1, opacity: 1 }}
              exit={isMobile ? { y: "100%" } : { scale: 0.9, opacity: 0 }}
              transition={isMobile ? { type: "spring", damping: 25, stiffness: 300 } : { duration: 0.2 }}
              drag={isMobile ? "y" : false}
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={0.2}
              onDragEnd={(_, info) => {
                if (isMobile && info.offset.y > 150) {
                  setIsConfirmModalOpen(false);
                  setPendingMove(null);
                  loadLeads(true);
                }
              }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-[32px] md:rounded-lg w-full max-w-sm shadow-xl text-gray-900 border-t-4 border-orange-500 max-h-[95vh] flex flex-col overflow-hidden"
            >
              <div className="shrink-0 px-6 pt-6">
                <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-4 md:hidden" />
                <h2 className="text-lg font-bold text-orange-600 mb-4 flex items-center gap-2"><AlertCircle size={20} /> Mover para trás?</h2>
              </div>

              <div className="overflow-y-auto flex-1 px-6 pb-6 custom-scrollbar">
                <p className="text-sm text-gray-600 mb-6 font-medium">Deseja realmente retroceder este lead para uma etapa anterior do funil?</p>
                <div className="flex gap-3">
                  <button onClick={confirmBackwardsMove} className="flex-1 bg-orange-600 text-white p-2 rounded font-bold hover:bg-orange-700 transition-all">Sim, mover</button>
                  <button onClick={() => { setIsConfirmModalOpen(false); setPendingMove(null); loadLeads(true); }} className="flex-1 bg-gray-100 p-2 rounded font-bold hover:bg-gray-200 transition-all">Não, cancelar</button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AgendamentoModal
        aberto={!!agendamento}
        modo={agendamento?.modo ?? "mover"}
        nomeDoLead={agendamento?.nome ?? ""}
        valorInicial={agendamento?.valorInicial}
        enviando={enviandoAgendamento}
        erro={erroAgendamento}
        onConfirmar={confirmarAgendamento}
        onCancelar={cancelarAgendamento}
        googleAgenda={
          googleAgendaLigada && agendamento && activeTenantId
            ? {
                tenantId: activeTenantId,
                leadId: agendamento.leadId,
                podeConectar: podeConectarGoogleAgenda,
                temEvento: agendamento.temEvento,
                duracaoDoLead: agendamento.duracaoMin,
              }
            : undefined
        }
      />

      {/* Pergunta ao sair de "Agendados" com evento na agenda (crm-google-agenda RF-26) */}
      {saidaDaAgenda && (
        <div onClick={fecharSaidaDaAgenda} className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center md:p-4 z-50 text-gray-900">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="saida-da-agenda-titulo"
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-t-[32px] md:rounded-lg w-full max-w-sm shadow-xl border-t-4 border-brand-blue p-6"
          >
            <div className="flex justify-between items-start gap-4 mb-6">
              <h2 id="saida-da-agenda-titulo" className="text-lg font-bold text-brand-blue">Tirar também da sua agenda?</h2>
              <button type="button" onClick={fecharSaidaDaAgenda} aria-label="Fechar" className="text-gray-400 hover:text-gray-600">
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <div className="flex gap-3">
              <button type="button" onClick={() => responderSaidaDaAgenda(true)} className="flex-1 bg-brand-blue text-white p-2 rounded font-bold hover:brightness-110">Tirar da agenda</button>
              <button type="button" onClick={() => responderSaidaDaAgenda(false)} className="flex-1 bg-gray-100 p-2 rounded font-bold hover:bg-gray-200">Manter na agenda</button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Move Modal (Bottom Sheet) */}
      <AnimatePresence>
        {isQuickMoveModalOpen && quickMoveLead && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => { setIsQuickMoveModalOpen(false); setQuickMoveLead(null); }}
            className="fixed inset-0 bg-black/60 z-[70] flex items-end"
          >
            <motion.div
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              drag="y"
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={0.2}
              onDragEnd={(_, info) => {
                if (info.offset.y > 150) {
                  setIsQuickMoveModalOpen(false);
                  setQuickMoveLead(null);
                }
              }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white w-full rounded-t-[32px] p-6 pb-10 shadow-2xl"
            >
              <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-6" />
              <div className="mb-6">
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Mover Lead</p>
                <h3 className="text-xl font-black text-gray-800 truncate">{quickMoveLead.nome}</h3>
              </div>
              
              <div className="grid gap-3">
                {colunas.map((col) => {
                  const atual = col.id === quickMoveLead.status;
                  return (
                    <button
                      key={col.id}
                      type="button"
                      disabled={atual}
                      onClick={() => {
                        if (atual) return;
                        const sourceColDef = colunas.find(c => c.id === quickMoveLead.status);
                        const destColDef = col;
                        
                        const moveData = {
                          draggableId: quickMoveLead.id,
                          sourceId: quickMoveLead.status,
                          destinationId: col.id
                        };

                        if (googleAgendaLigada && quickMoveLead.status === "AGENDADO" && col.id !== "GANHO" && quickMoveLead.google_situacao === "ok") {
                          setSaidaDaAgenda({ draggableId: quickMoveLead.id, destinationId: col.id, sourceId: quickMoveLead.status });
                        } else if (agendamentoLigado && !atividadesLigadas && col.id === "AGENDADO") {
                          abrirAgendamento(quickMoveLead, "mover");
                        } else if (!atividadesLigadas && col.id === "GANHO") {
                          setPendingMove(moveData);
                          setIsSaleModalOpen(true);
                        } else if (destColDef.order < (sourceColDef?.order || 0)) {
                          setPendingMove(moveData);
                          setIsConfirmModalOpen(true);
                        } else if (atividadesLigadas) {
                          void seguirParaColuna(quickMoveLead, quickMoveLead.status, col);
                        } else {
                          executeMove(quickMoveLead.id, col.id, { origemId: quickMoveLead.status });
                        }
                        
                        setIsQuickMoveModalOpen(false);
                        setQuickMoveLead(null);
                      }}
                      className="w-full flex items-center justify-between p-4 bg-gray-50 active:bg-primary-50 rounded-2xl border border-gray-100 active:border-primary-200 transition-all group"
                    >
                      <span className="font-bold text-gray-700 group-active:text-primary-700">{col.title}</span>
                      <ArrowRightLeft size={18} className="text-gray-300 group-active:text-primary-400" />
                    </button>
                  );
                })}
              </div>
              
              <button 
                onClick={() => { setIsQuickMoveModalOpen(false); setQuickMoveLead(null); }}
                className="w-full mt-6 p-4 text-sm font-bold text-gray-500 hover:text-gray-700"
              >
                Cancelar
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {adiarAlvo && (
        <AdiarLead
          enviando={enviandoAdiar}
          erro={erroAdiar}
          onCancelar={() => { if (!enviandoAdiarRef.current) setAdiarAlvo(null); }}
          onConfirmar={confirmarAdiar}
        />
      )}

      {ficha && (
        <FichaDoLead
          key={`${ficha.id}-${fichaPedido.aba}-${fichaPedido.consulta}`}
          lead={ficha}
          tenantId={activeTenantId || ""}
          emailDaSessao={(emDemo ? AUTOR_DA_DEMO.email : session?.email) || ""}
          podeEditar={podeEditar}
          podeExcluir={pode("crm.lead.excluir")}
          origens={origens}
          atividadesLigadas={atividadesLigadas}
          papel={colunas.find((coluna) => coluna.id === ficha.status)?.papel}
          onAdiar={() => abrirAdiar(ficha)}
          abaInicial={fichaPedido.aba}
          pedidoConsulta={fichaPedido.consulta}
          tipoInicial={fichaPedido.tipo as TipoDeAtividade | undefined}
          acaoDoMovimento={movimento && movimento.leadId === ficha.id ? movimento.acao : undefined}
          onConcluirMovimento={async (corpo) => {
            if (!movimento || movimento.leadId !== ficha.id) return;
            const venda = corpo.tipo === "venda" ? { valor: Number(corpo.descricao), data: corpo.vence_em } : undefined;
            await LeadService.updateStatus(
              movimento.leadId,
              movimento.destino,
              venda?.valor ?? 0,
              venda?.data,
              activeTenantId,
              movimento.removerDaAgenda,
              {
                status_origem: movimento.origem,
                atividade: corpo.tipo === "venda" ? undefined : corpo,
                venda,
              },
            );
            if (movimento.origem !== movimento.destino) emitir("crm_demo_card_movido");
            setMovimento(null);
            loadLeads(true);
          }}
          onAtividadeMudou={() => setVersaoAtividades((valor) => valor + 1)}
          onFechar={() => {
            if (movimento) loadLeads(true);
            setMovimento(null);
            setFicha(null);
          }}
          onSalvo={() => {
            setFicha(null);
            loadLeads(true);
          }}
          onExcluir={() => {
            setEditingLeadId(ficha.id);
            setIsDeleteConfirmModalOpen(true);
          }}
          onRegistrarVenda={() => {
            setSelectedCustomer(ficha);
            setIsNewSaleModalOpen(true);
            setFicha(null);
          }}
        />
      )}

      {/* Modal de Confirmação de Exclusão */}
      <AnimatePresence>
        {isDeleteConfirmModalOpen && editingLeadId && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => { setIsDeleteConfirmModalOpen(false); setDeleteConfirmText(""); }}
            className="fixed inset-0 bg-black/60 flex items-end md:items-center justify-center md:p-4 z-[80] backdrop-blur-sm text-gray-900"
          >
            <motion.div 
              initial={isMobile ? { y: "100%" } : { scale: 0.9, opacity: 0 }}
              animate={isMobile ? { y: 0 } : { scale: 1, opacity: 1 }}
              exit={isMobile ? { y: "100%" } : { scale: 0.9, opacity: 0 }}
              transition={isMobile ? { type: "spring", damping: 25, stiffness: 300 } : { duration: 0.2 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-[32px] md:rounded-lg w-full max-w-sm shadow-2xl border-t-4 border-red-500 max-h-[95vh] flex flex-col overflow-hidden"
            >
              <div className="shrink-0 px-6 pt-6 text-center">
                <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-4 md:hidden" />
                <div className="bg-red-50 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4">
                  <AlertTriangle size={32} className="text-red-600" />
                </div>
                <h2 className="text-xl font-black text-red-600 mb-2">Excluir {(Object.values(boardData).flat() as any[]).find((l: any) => l.id === editingLeadId)?.nome || "este Lead"}?</h2>
                <p className="text-sm text-gray-500 font-medium px-4">Esta ação é irreversível e apagará todo o histórico de vendas e contatos.</p>
              </div>

              <div className="overflow-y-auto flex-1 px-6 py-6 space-y-4">
                <div className="bg-amber-50 p-4 rounded-xl border border-amber-200">
                  <p className="text-xs text-amber-800 font-bold uppercase mb-1">Dica de Gestão</p>
                  <p className="text-[11px] text-amber-700 leading-relaxed">Se o motivo for falta de interesse, recomendamos mover para a coluna <span className="font-bold">PERDIDO</span> para manter suas estatísticas de funil precisas.</p>
                </div>

                <div>
                  <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">Para confirmar, digite <span className="text-red-600 italic">excluir</span> abaixo:</label>
                  <input 
                    type="text" 
                    value={deleteConfirmationText} 
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="Digite excluir"
                    className="w-full border-2 border-red-100 p-3 rounded-xl outline-none focus:border-red-500 text-center font-bold transition-all"
                  />
                </div>

                <div className="flex flex-col gap-2">
                  <button 
                    onClick={handleDeleteLead}
                    disabled={deleteConfirmationText.toLowerCase() !== "excluir"}
                    className="w-full bg-red-600 text-white p-4 rounded-xl font-bold shadow-lg shadow-red-200 active:scale-95 transition-all disabled:opacity-30 disabled:grayscale disabled:pointer-events-none"
                  >
                    Sim, excluir permanentemente
                  </button>
                  <button 
                    onClick={() => { setIsDeleteConfirmModalOpen(false); setDeleteConfirmText(""); }}
                    className="w-full bg-gray-50 text-gray-500 p-4 rounded-xl font-bold hover:bg-gray-100 transition-all"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <style jsx global>{`.custom-scrollbar::-webkit-scrollbar { width: 4px; } .custom-scrollbar::-webkit-scrollbar-track { background: transparent; } .custom-scrollbar::-webkit-scrollbar-thumb { background: #e2e8f0; border-radius: 10px; } .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #cbd5e1; }`}</style>
    </div>
  );
}

export default function KanbanPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-gray-500">Carregando interface...</div>}>
      <KanbanContent />
    </Suspense>
  );
}
