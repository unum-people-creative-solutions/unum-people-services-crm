import axios from 'axios';
import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthGuard from '@/components/AuthGuard';
import { LeadService } from '@/services/api';
import { useAuthStore } from '@/store/authStore';
import { esquecerMemoriaDaDemo } from '@/demo/armazenamento';
import { responderPelaDemo } from '@/demo/adaptador';
import * as rotas from '@/demo/rotas';
import { reiniciarJornadaParaTeste } from '@/demo/jornada';
import {
  CHAVE_VISITA,
  CHAVE_VISITANTE,
  S,
  V,
  chavesDeJornada,
  definirGpc,
  definirVisibilidade,
  desinstalarRede,
  esconderPagina,
  instalarRede,
  type Rede,
} from '@/test/jornadaDaDemo';
import KanbanDoCrm from '@/app/(dashboard)/kanban/page';
import { AcessosProvider } from '@/contexts/AcessosContext';
import { TenantProvider } from '@/contexts/TenantContext';
import DemoLayout from './layout';
import DemoPage from './page';
import ConfiguracoesDaDemo from './configuracoes/page';

// plano crm-demonstracao-jornada, S1: cada gesto da demo vira um evento, e nada digitado sai.
// Os testes montam as páginas reais sob /demo (como demo.planos.test.tsx) e não mocam @/services/api.
// Relógio: só `Date` é falso (2026-12-09 12:00 em Brasília).

const nav = vi.hoisted(() => ({ pathname: '/demo', params: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => nav.params,
}));
vi.mock('@/lib/pkce', () => ({ redirectToHostedUI: vi.fn(async () => {}), logoutFromHostedUI: vi.fn() }));
const dnd = vi.hoisted(() => ({ onDragEnd: null as null | ((r: unknown) => Promise<void> | void) }));
vi.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children, onDragEnd }: any) => {
    dnd.onDragEnd = onDragEnd;
    return <div>{children}</div>;
  },
  Droppable: ({ children }: any) => children({ draggableProps: {}, innerRef: vi.fn(), droppableProps: {}, placeholder: null }, {}),
  Draggable: ({ children }: any) => children({ draggableProps: {}, innerRef: vi.fn(), dragHandleProps: {} }, {}),
}));
vi.mock('xlsx', () => ({ utils: {}, writeFile: vi.fn() }));

const AGORA = new Date('2026-12-09T12:00:00-03:00');
const LEADS_DE_EXEMPLO = ['Mariana Costa', 'Rafael Lima', 'Beatriz Nogueira', 'José Almeida', 'Camila Ribeiro', 'Paulo Henrique Souza', 'Fernanda Duarte', 'Luciana Martins', 'Carlos Eduardo Pires', 'Ana Paula Ferreira'];

type Usuario = ReturnType<typeof userEvent.setup>;
let rede: Rede;
// O que `sendBeacon` já tinha recebido quando cada clique chegou ao window.
let beaconsNoClique: number[] = [];

function montarQuadro(busca = '') {
  nav.pathname = '/demo';
  window.history.pushState({}, '', `/demo${busca}`);
  return render(
    <AuthGuard>
      <DemoLayout>
        <DemoPage />
      </DemoLayout>
    </AuthGuard>,
  );
}

function montarConfiguracoes() {
  nav.pathname = '/demo/configuracoes';
  window.history.pushState({}, '', '/demo/configuracoes');
  return render(
    <AuthGuard>
      <DemoLayout>
        <ConfiguracoesDaDemo />
      </DemoLayout>
    </AuthGuard>,
  );
}

async function quadroPronto() {
  await screen.findByText('Mariana Costa');
  await waitFor(() => expect(screen.queryByText(/Sincronizando/i)).not.toBeInTheDocument());
}

// Abre o quadro, espera o lote da abertura sair e zera o que a rede guardou.
async function abrirQuadro(busca = '') {
  const tela = montarQuadro(busca);
  await quadroPronto();
  await waitFor(() => expect(rede.envios.length).toBeGreaterThan(0));
  rede.limpar();
  return tela;
}

// `esperarOLote`: só na primeira abertura da carga o lote de crm_demo_aberta sai; numa segunda tela
// da mesma carga (o visitante troca de página) não há lote novo para esperar.
async function abrirConfiguracoes(esperarOLote = true) {
  const tela = montarConfiguracoes();
  await screen.findByRole('tablist', { name: 'Configurações' });
  if (esperarOLote) {
    await waitFor(() => expect(rede.envios.length).toBeGreaterThan(0));
    rede.limpar();
  }
  return tela;
}

const regiao = (nome: string) => screen.getByRole('region', { name: nome });
const faixa = () => screen.getByRole('group', { name: 'Aviso da demonstração' });

function cartaoDe(nome: string): HTMLElement {
  return screen.getByText(nome).closest('article, li, div.group, div[class*="rounded"]') as HTMLElement;
}

async function abrirFicha(user: Usuario, nome: string) {
  const card = cartaoDe(nome);
  const botoes = within(card).queryAllByRole('button', { name: 'Editar lead' });
  const botao = botoes.length ? botoes[0] : card.parentElement && within(card.parentElement).getByRole('button', { name: 'Editar lead' });
  await user.click(botao as HTMLElement);
  return screen.findByRole('dialog', { name: 'Ficha do lead' });
}

async function fecharFicha(user: Usuario) {
  const ficha = screen.queryByRole('dialog', { name: 'Ficha do lead' });
  if (!ficha) return;
  await user.click(within(ficha).getByRole('button', { name: 'Fechar' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ficha do lead' })).not.toBeInTheDocument());
}

async function arrastar(leadId: string, de: string, para: string, indices: [number, number] = [0, 0]) {
  await act(async () => {
    await dnd.onDragEnd!({ type: 'DEFAULT', draggableId: leadId, source: { droppableId: de, index: indices[0] }, destination: { droppableId: para, index: indices[1] } });
  });
}

async function abrirNovoLead(user: Usuario) {
  await user.click(screen.getByRole('button', { name: /Menu Principal/i }));
  await user.click(screen.getAllByText('Novo Lead Manual')[0]);
  await screen.findByRole('heading', { name: /Novo Lead Manual/i });
}

async function criarLead(user: Usuario, campos: { nome: string; telefone?: string; email?: string; cpf?: string; origem?: string }) {
  await abrirNovoLead(user);
  await user.type(screen.getByLabelText(/Nome/i), campos.nome);
  await user.type(screen.getByLabelText(/WhatsApp/i), campos.telefone ?? '11988887766');
  if (campos.email) await user.type(screen.getByLabelText(/E-mail/i), campos.email);
  if (campos.cpf) await user.type(screen.getByLabelText(/CPF/i), campos.cpf);
  if (campos.origem) await user.selectOptions(screen.getByLabelText('Origem'), campos.origem);
  await user.click(screen.getByRole('button', { name: /Criar Lead/i }));
  await within(regiao('Novos Leads')).findByText(campos.nome);
}

async function registrarHistorico(user: Usuario, ficha: HTMLElement, texto: string) {
  await user.click(within(ficha).getByRole('tab', { name: 'Histórico' }));
  await user.click(within(ficha).getByRole('button', { name: 'Novo registro' }));
  const modal = await screen.findByRole('dialog', { name: 'Novo registro' });
  await user.selectOptions(within(modal).getByRole('combobox', { name: 'Tipo' }), 'nota');
  await user.type(within(modal).getByRole('textbox', { name: 'Texto' }), texto);
  await user.click(within(modal).getByRole('button', { name: 'Registrar' }));
  await within(ficha).findByText(texto);
}

async function criarAtividade(user: Usuario, ficha: HTMLElement, tipo: 'ligar' | 'consulta', descricao: string) {
  await user.click(within(ficha).getByRole('tab', { name: 'Atividades' }));
  await user.click(within(ficha).getByRole('button', { name: 'Nova atividade' }));
  const modal = await screen.findByRole('dialog', { name: 'Nova atividade' });
  await user.selectOptions(within(modal).getByRole('combobox', { name: 'Tipo' }), tipo);
  const campo = within(modal).getByLabelText('Descrição');
  await user.clear(campo);
  await user.type(campo, descricao);
  fireEvent.change(within(modal).getByLabelText('Data'), { target: { value: '2026-12-12' } });
  fireEvent.change(within(modal).getByLabelText('Hora'), { target: { value: '14:00' } });
  await user.click(within(modal).getByRole('button', { name: 'Registrar atividade' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nova atividade' })).not.toBeInTheDocument());
}

async function registrarVenda(user: Usuario, cliente: string, digitado: string) {
  await user.click(screen.getByRole('button', { name: /Menu Principal/i }));
  await user.click(screen.getAllByText('Registrar Nova Venda')[0]);
  await user.type(screen.getByPlaceholderText(/Pesquisar cliente/i), cliente.slice(0, 4));
  await user.click(await screen.findByRole('button', { name: new RegExp(cliente, 'i') }));
  await user.type(screen.getByPlaceholderText('0,00'), digitado);
  fireEvent.change(document.getElementById('new-sale-date') as HTMLElement, { target: { value: '2026-12-15' } });
  await user.click(screen.getByRole('button', { name: /confirmar venda/i }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /confirmar venda/i })).not.toBeInTheDocument());
}

async function salvarFunilComProposta(user: Usuario) {
  await user.click(screen.getByRole('button', { name: /Menu Principal/i }));
  const [botao] = await screen.findAllByRole('button', { name: 'Editar funil' });
  await user.click(botao);
  await screen.findByRole('textbox', { name: 'Nome da coluna Novos Leads' });
  await user.click(screen.getByRole('button', { name: 'Adicionar coluna' }));
  await user.click(within(regiao('Nova etapa')).getByRole('button', { name: 'Mover para a esquerda' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Nome da coluna Nova etapa' }), { target: { value: 'Proposta' } });
  await user.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(screen.queryByRole('textbox', { name: /Nome da coluna/ })).not.toBeInTheDocument());
}

async function abrirAbaDeConfiguracoes(user: Usuario, aba: 'Google Agenda' | 'Google Ads') {
  await user.click(await screen.findByRole('tab', { name: new RegExp(aba) }));
}

const clicarEmConhecerOsPlanos = (user: Usuario, dentro: HTMLElement) => user.click(within(dentro).getByRole('link', { name: 'Conhecer os planos' }));

// O que o visitante já fez para chegar ao gesto não conta: sai o que está na fila e a rede zera.
function zerar() {
  esconderPagina();
  rede.limpar();
}

// Sai o que ficou na fila e devolve os eventos que a rede recebeu desde o último `rede.limpar()`.
async function eventosEnviados() {
  esconderPagina();
  return (await rede.eventos()).map(({ nome, caminho }) => ({ nome, caminho }));
}

const so = (nome: string) => ({ nome, caminho: '/demo' });

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  esquecerMemoriaDaDemo();
  reiniciarJornadaParaTeste();
  definirVisibilidade('visible');
  useAuthStore.setState({ session: null, isAuthenticated: false });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AGORA);
  dnd.onDragEnd = null;
  rede = instalarRede();
  beaconsNoClique = [];
  window.addEventListener('click', aoChegarAoWindow);
});

function aoChegarAoWindow(evento: Event) {
  beaconsNoClique.push(rede.beacon.mock.calls.length);
  // O link sai da demo: o jsdom não navega, e o teste só olha o que já tinha saído.
  if ((evento.target as HTMLElement | null)?.closest?.('a[href]')) evento.preventDefault();
}

afterEach(() => {
  window.removeEventListener('click', aoChegarAoWindow);
  cleanup();
  vi.useRealTimers();
  desinstalarRede();
  vi.restoreAllMocks();
  useAuthStore.setState({ session: null, isAuthenticated: false });
});

describe('jornada da demo: cada gesto emite o seu evento', () => {
  it('[C13] criar um lead pelo Novo Lead Manual emite um crm_demo_lead_criado', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await criarLead(user, { nome: 'Maria Teste', telefone: '11988887766', origem: 'Indicação' });
    expect(await eventosEnviados()).toEqual([so('crm_demo_lead_criado')]);
  });

  it('[C14] mover um card de Novos Leads para Em Atendimento emite um crm_demo_card_movido', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await arrastar('demo-lead-01', 'NOVO', 'ATENDIMENTO');
    await fecharFicha(user);
    expect(await eventosEnviados()).toEqual([so('crm_demo_card_movido')]);
  });

  it('[C15] abrir a ficha pelo botão Editar lead emite um crm_demo_ficha_aberta', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await abrirFicha(user, 'Mariana Costa');
    expect(await eventosEnviados()).toEqual([so('crm_demo_ficha_aberta')]);
  });

  it('[C16] registrar uma venda de R$ 100,00 pela Nova Venda emite um crm_demo_venda_registrada', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await registrarVenda(user, 'Mariana', '10000');
    expect(await eventosEnviados()).toEqual([so('crm_demo_venda_registrada')]);
  });

  it('[C17] registrar um item de nota no histórico da ficha emite um crm_demo_historico_registrado', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    zerar();
    await registrarHistorico(user, ficha, 'Pediu o orçamento');
    expect(await eventosEnviados()).toEqual([so('crm_demo_historico_registrado')]);
  });

  it('[C18] criar uma atividade do tipo ligar emite um crm_demo_atividade_criada', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    zerar();
    await criarAtividade(user, ficha, 'ligar', 'Retornar a ligação');
    expect(await eventosEnviados()).toEqual([so('crm_demo_atividade_criada')]);
  });

  it('[C19] agendar uma consulta na ficha emite um crm_demo_agendado', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    zerar();
    await criarAtividade(user, ficha, 'consulta', 'Primeira consulta');
    expect(await eventosEnviados()).toEqual([so('crm_demo_agendado')]);
  });

  it('[C45] registrar uma venda pela aba Vendas da ficha emite um crm_demo_venda_registrada', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    zerar();
    await user.click(within(ficha).getByRole('tab', { name: 'Vendas' }));
    const formulario = within(ficha).getByRole('form', { name: 'Nova venda' });
    await user.type(within(formulario).getByLabelText('Valor'), '100');
    fireEvent.change(within(formulario).getByLabelText('Data'), { target: { value: '2026-12-15' } });
    await user.click(within(formulario).getByRole('button', { name: 'Registrar venda' }));
    // A ficha não relê as vendas ao registrar: o teste espera a gravação assentar.
    await act(async () => {
      await new Promise((resolver) => setTimeout(resolver, 50));
    });
    expect(await eventosEnviados()).toEqual([so('crm_demo_venda_registrada')]);
  });

  it('[C46] arrastar para Agendados e registrar a consulta pedida emite crm_demo_card_movido e crm_demo_agendado, um de cada', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await arrastar('demo-lead-01', 'NOVO', 'AGENDADO');
    const modal = await screen.findByRole('dialog', { name: 'Nova atividade' });
    const campo = within(modal).getByLabelText('Descrição');
    await user.clear(campo);
    await user.type(campo, 'Primeira consulta');
    fireEvent.change(within(modal).getByLabelText('Data'), { target: { value: '2026-12-11' } });
    fireEvent.change(within(modal).getByLabelText('Hora'), { target: { value: '14:00' } });
    await user.click(within(modal).getByRole('button', { name: 'Registrar atividade' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nova atividade' })).not.toBeInTheDocument());
    expect(await eventosEnviados()).toEqual([so('crm_demo_card_movido'), so('crm_demo_agendado')]);
  });

  it('[C47] arrastar para Ganho e registrar a venda pedida emite crm_demo_card_movido e crm_demo_venda_registrada, um de cada', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await arrastar('demo-lead-02', 'NOVO', 'GANHO');
    const ficha = await screen.findByRole('dialog', { name: 'Ficha do lead' });
    const formulario = await within(ficha).findByRole('form', { name: 'Nova venda' });
    await user.type(within(formulario).getByLabelText('Valor'), '100');
    fireEvent.change(within(formulario).getByLabelText('Data'), { target: { value: '2026-12-15' } });
    await user.click(within(formulario).getByRole('button', { name: 'Registrar venda' }));
    await waitFor(() => expect(within(regiao('Ganho (Conversão)')).getByText('Rafael Lima')).toBeInTheDocument());
    expect(await eventosEnviados()).toEqual([so('crm_demo_card_movido'), so('crm_demo_venda_registrada')]);
  });

  it('[C20] salvar o funil com a etapa Proposta emite um crm_demo_funil_salvo', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await salvarFunilComProposta(user);
    expect(await eventosEnviados()).toEqual([so('crm_demo_funil_salvo')]);
  });

  it('[C21] chegar em /demo/configuracoes emite um crm_demo_integracao_aberta: a aba Google Ads já chega aberta', async () => {
    montarConfiguracoes();
    expect(await screen.findByRole('tab', { name: /Google Ads/ })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(rede.envios.length).toBeGreaterThan(0));
    expect((await rede.eventos()).map(({ nome, caminho }) => ({ nome, caminho }))).toEqual([so('crm_demo_aberta'), so('crm_demo_integracao_aberta')]);
  });

  it('[C21] trocar para a Google Agenda e voltar à Google Ads emite um crm_demo_integracao_aberta por troca, 2 no total', async () => {
    const user = userEvent.setup();
    await abrirConfiguracoes();
    await abrirAbaDeConfiguracoes(user, 'Google Agenda');
    await abrirAbaDeConfiguracoes(user, 'Google Ads');
    expect(await eventosEnviados()).toEqual([so('crm_demo_integracao_aberta'), so('crm_demo_integracao_aberta')]);
  });

  it('[C21] clicar na aba que já está aberta não emite crm_demo_integracao_aberta, nem na que chegou aberta nem na que o visitante abriu', async () => {
    const user = userEvent.setup();
    await abrirConfiguracoes();
    await abrirAbaDeConfiguracoes(user, 'Google Ads');
    await abrirAbaDeConfiguracoes(user, 'Google Ads');
    expect(await eventosEnviados()).toEqual([]);
    rede.limpar();
    await abrirAbaDeConfiguracoes(user, 'Google Agenda');
    await abrirAbaDeConfiguracoes(user, 'Google Agenda');
    await abrirAbaDeConfiguracoes(user, 'Google Agenda');
    expect(await eventosEnviados()).toEqual([so('crm_demo_integracao_aberta')]);
  });

  it('[C48] confirmar Recomeçar com a Google Ads aberta não emite crm_demo_integracao_aberta: a aba só foi desenhada de novo', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await abrirConfiguracoes();
    await user.click(screen.getByRole('button', { name: 'Recomeçar demonstração' }));
    expect(await screen.findByRole('tab', { name: /Google Ads/ })).toHaveAttribute('aria-selected', 'true');
    expect(await eventosEnviados()).toEqual([so('crm_demo_recomecada')]);
  });

  it('[C48] confirmar Recomeçar com a Google Agenda aberta não emite crm_demo_integracao_aberta pela Google Ads que volta', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await abrirConfiguracoes();
    await abrirAbaDeConfiguracoes(user, 'Google Agenda');
    await user.click(screen.getByRole('button', { name: 'Recomeçar demonstração' }));
    expect(await screen.findByRole('tab', { name: /Google Ads/ })).toHaveAttribute('aria-selected', 'true');
    expect(await eventosEnviados()).toEqual([so('crm_demo_integracao_aberta'), so('crm_demo_recomecada')]);
  });

  it('[C48] a gravação vinda de outra aba do navegador, que remonta as telas, não emite crm_demo_integracao_aberta', async () => {
    await abrirConfiguracoes();
    const antes = screen.getByRole('tablist', { name: 'Configurações' });
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
    });
    await waitFor(() => expect(screen.getByRole('tablist', { name: 'Configurações' })).not.toBe(antes));
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C49] sair de /demo/configuracoes e voltar emite um crm_demo_integracao_aberta por chegada, 2 no total', async () => {
    const tela = await abrirConfiguracoes();
    const com = (filho: ReactNode) => (
      <AuthGuard>
        <DemoLayout>{filho}</DemoLayout>
      </AuthGuard>
    );
    tela.rerender(com(<p>fora das configurações</p>));
    await screen.findByText('fora das configurações');
    tela.rerender(com(<ConfiguracoesDaDemo />));
    await screen.findByRole('tablist', { name: 'Configurações' });
    expect(await eventosEnviados()).toEqual([so('crm_demo_integracao_aberta')]);
  });

  it('[C49] sob StrictMode (efeitos montados duas vezes) chegar em /demo/configuracoes emite um só crm_demo_integracao_aberta', async () => {
    nav.pathname = '/demo/configuracoes';
    window.history.pushState({}, '', '/demo/configuracoes');
    render(
      <StrictMode>
        <AuthGuard>
          <DemoLayout>
            <ConfiguracoesDaDemo />
          </DemoLayout>
        </AuthGuard>
      </StrictMode>,
    );
    await screen.findByRole('tablist', { name: 'Configurações' });
    await waitFor(() => expect(rede.envios.length).toBeGreaterThan(0));
    expect((await rede.nomes()).filter((nome) => nome === 'crm_demo_integracao_aberta')).toEqual(['crm_demo_integracao_aberta']);
  });

  it('[C22] confirmar Recomeçar demonstração emite um crm_demo_recomecada', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await abrirQuadro();
    await user.click(screen.getByRole('button', { name: 'Recomeçar demonstração' }));
    expect(await eventosEnviados()).toEqual([so('crm_demo_recomecada')]);
  });

  it('[C22] cancelar o Recomeçar demonstração não emite nenhum evento', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await abrirQuadro();
    await user.click(screen.getByRole('button', { name: 'Recomeçar demonstração' }));
    expect(await eventosEnviados()).toEqual([]);
  });

  const LUGARES = [
    ['a faixa em /demo', async (user: Usuario) => { await abrirQuadro(); return faixa(); }],
    ['a faixa em /demo/configuracoes', async (user: Usuario) => { await abrirConfiguracoes(); return faixa(); }],
    ['a aba Google Agenda', async (user: Usuario) => { await abrirConfiguracoes(); await abrirAbaDeConfiguracoes(user, 'Google Agenda'); return screen.getByRole('tabpanel'); }],
    ['a aba Google Ads', async (user: Usuario) => { await abrirConfiguracoes(); await abrirAbaDeConfiguracoes(user, 'Google Ads'); return screen.getByRole('tabpanel'); }],
  ] as const;

  it.each(LUGARES)('[C23] "Conhecer os planos" em %s emite um crm_demo_planos', async (_lugar, preparar) => {
    const user = userEvent.setup();
    const dentro = await preparar(user);
    rede.limpar();
    await clicarEmConhecerOsPlanos(user, dentro);
    const planos = (await eventosEnviados()).filter((evento) => evento.nome === 'crm_demo_planos');
    expect(planos).toEqual([so('crm_demo_planos')]);
  });

  it.each(LUGARES)('[C36] o lote com crm_demo_planos de %s já saiu quando o clique chega ao window', async (_lugar, preparar) => {
    const user = userEvent.setup();
    const dentro = await preparar(user);
    rede.limpar();
    beaconsNoClique = [];
    await clicarEmConhecerOsPlanos(user, dentro);
    expect(beaconsNoClique).toEqual([1]);
    const [, blob] = rede.beacon.mock.calls[0] as [string, Blob];
    expect(JSON.parse(await blob.text()).eventos.map((e: { nome: string }) => e.nome)).toContain('crm_demo_planos');
  });

  it('[C24] editar os dados de um lead pela ficha não emite evento', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    zerar();
    const nome = within(ficha).getByLabelText('Nome');
    await user.clear(nome);
    await user.type(nome, 'Mariana Costa Souza');
    await user.click(within(ficha).getByRole('button', { name: 'Salvar Alterações' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ficha do lead' })).not.toBeInTheDocument());
    await screen.findByText('Mariana Costa Souza');
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C24] apagar um lead não emite evento', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    zerar();
    await user.click(within(ficha).getByRole('button', { name: 'Excluir lead' }));
    await user.type(await screen.findByPlaceholderText('Digite excluir'), 'excluir');
    await user.click(screen.getByRole('button', { name: 'Sim, excluir permanentemente' }));
    await waitFor(() => expect(screen.queryByText('Mariana Costa')).not.toBeInTheDocument());
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C24] adiar um lead não emite evento', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await user.click(within(cartaoDe('Rafael Lima')).getByRole('button', { name: 'Adiar' }));
    const dialogo = await screen.findByRole('dialog', { name: 'Adiar lead' });
    await user.click(within(dialogo).getByRole('button', { name: 'Amanhã' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Adiar lead' })).not.toBeInTheDocument());
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C24] concluir uma atividade não emite evento', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Paulo Henrique Souza');
    await user.click(within(ficha).getByRole('tab', { name: 'Atividades' }));
    const atividade = await within(ficha).findByRole('article', { name: /Consulta/ });
    zerar();
    await user.click(within(atividade).getByRole('button', { name: 'Concluir' }));
    await waitFor(() => expect(within(ficha).getByRole('article', { name: /Consulta/ })).toHaveTextContent('Status — Feita'));
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C24] salvar a lista de origens não emite evento', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await abrirNovoLead(user);
    await user.click(await screen.findByRole('button', { name: 'Editar origens' }));
    const dialogo = await screen.findByRole('dialog', { name: 'Origens' });
    await user.type(within(dialogo).getByLabelText('Nova origem'), 'Feira');
    await user.click(within(dialogo).getByRole('button', { name: 'Adicionar' }));
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Origens' })).not.toBeInTheDocument());
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C24] trocar o filtro do quadro para Hoje não emite evento', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await user.click(screen.getByRole('button', { name: /^Filtros/ }));
    await user.click(await screen.findByRole('button', { name: 'Hoje' }));
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C25] soltar o card na mesma coluna de onde saiu não emite crm_demo_card_movido', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await arrastar('demo-lead-01', 'NOVO', 'NOVO', [0, 1]);
    await fecharFicha(user);
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C25] arrastar um card para Ganho e cancelar a pergunta da venda não emite crm_demo_card_movido', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await arrastar('demo-lead-02', 'NOVO', 'GANHO');
    await screen.findByRole('dialog', { name: 'Ficha do lead' });
    await fecharFicha(user);
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C25] criar um lead com nome de 1 letra, recusado, não emite crm_demo_lead_criado', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await abrirNovoLead(user);
    await user.type(screen.getByLabelText(/Nome/i), 'M');
    await user.type(screen.getByLabelText(/WhatsApp/i), '11988887766');
    fireEvent.submit(screen.getByRole('button', { name: /Criar Lead/i }).closest('form') as HTMLFormElement);
    expect(await screen.findByText('Nome deve ter pelo menos 2 caracteres')).toBeInTheDocument();
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C25] criar um lead que a API recusa com 400 não emite crm_demo_lead_criado', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'alert').mockImplementation(() => {});
    vi.spyOn(LeadService, 'create').mockRejectedValue({ response: { status: 400, data: { error: 'invalido' } } });
    await abrirQuadro();
    await abrirNovoLead(user);
    await user.type(screen.getByLabelText(/Nome/i), 'Maria Teste');
    await user.type(screen.getByLabelText(/WhatsApp/i), '11988887766');
    await user.click(screen.getByRole('button', { name: /Criar Lead/i }));
    await waitFor(() => expect(window.alert).toHaveBeenCalled());
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C26] em /demo/configuracoes os eventos saem com caminho /demo', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await abrirConfiguracoes();
    await abrirAbaDeConfiguracoes(user, 'Google Agenda');
    await user.click(screen.getByRole('button', { name: 'Recomeçar demonstração' }));
    await clicarEmConhecerOsPlanos(user, faixa());
    const eventos = await eventosEnviados();
    expect(eventos).toEqual([so('crm_demo_integracao_aberta'), so('crm_demo_recomecada'), so('crm_demo_planos')]);
    expect(eventos.map((e) => e.caminho)).not.toContain('/demo/configuracoes');
  });
});

// As 9 coisas que o visitante digita, nas formas em que podem aparecer num pedido.
const DIGITADOS = {
  nome: ['Maria Teste'],
  telefone: ['(11) 98888-7766', '11988887766'],
  email: ['maria.teste@exemplo.com'],
  cpf: ['529.982.247-25', '52998224725'],
  valor: ['7777,77', '7.777,77', '777777', '7777.77'],
  anotacao: ['anotacao-sigilosa'],
  historico: ['historico-sigiloso'],
  atividade: ['atividade-sigilosa'],
  etapa: ['Proposta'],
} as const;

const OS_12 = [
  'crm_demo_aberta',
  'crm_demo_lead_criado',
  'crm_demo_card_movido',
  'crm_demo_ficha_aberta',
  'crm_demo_venda_registrada',
  'crm_demo_historico_registrado',
  'crm_demo_atividade_criada',
  'crm_demo_agendado',
  'crm_demo_funil_salvo',
  'crm_demo_integracao_aberta',
  'crm_demo_recomecada',
  'crm_demo_planos',
];

// Os 12 gestos, com os 9 valores digitados. Termina em /demo/configuracoes, como o visitante.
async function sessaoDeGestos(user: Usuario) {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  await abrirQuadro();
  await criarLead(user, { nome: 'Maria Teste', telefone: '11988887766', email: 'maria.teste@exemplo.com', cpf: '52998224725', origem: 'Indicação' });
  await arrastar('demo-lead-02', 'NOVO', 'ATENDIMENTO');
  await fecharFicha(user);

  const dados = await abrirFicha(user, 'Mariana Costa');
  await user.type(within(dados).getByLabelText('Anotações'), 'anotacao-sigilosa');
  await user.click(within(dados).getByRole('button', { name: 'Salvar Alterações' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ficha do lead' })).not.toBeInTheDocument());

  const ficha = await abrirFicha(user, 'Mariana Costa');
  await registrarHistorico(user, ficha, 'historico-sigiloso');
  await criarAtividade(user, ficha, 'ligar', 'atividade-sigilosa');
  await criarAtividade(user, ficha, 'consulta', 'atividade-sigilosa');
  await fecharFicha(user);

  await registrarVenda(user, 'José', '777777');
  await salvarFunilComProposta(user);

  cleanup();
  await abrirConfiguracoes(false);
  await abrirAbaDeConfiguracoes(user, 'Google Agenda');
  await user.click(screen.getByRole('button', { name: 'Recomeçar demonstração' }));
  await abrirAbaDeConfiguracoes(user, 'Google Ads');
  await clicarEmConhecerOsPlanos(user, screen.getByRole('tabpanel'));
  esconderPagina();
}

describe('jornada da demo: sessão completa', () => {
  it('[C30] nenhum dos 9 valores digitados vai na URL, nos cabeçalhos ou no corpo, e cada evento tem só nome, caminho e em', async () => {
    const user = userEvent.setup();
    // `abrirQuadro` apaga o que a rede guardou depois do lote da abertura: cada `limpar` guarda antes.
    const guardados: Array<{ url: string; cabecalhos: string; corpo: string }> = [];
    const leituras: Array<Promise<void>> = [];
    const guardarPedidos = () => {
      for (const pedido of rede.todosOsPedidos.splice(0)) {
        const corpo = pedido.init?.body;
        leituras.push(
          (async () => {
            guardados.push({
              url: pedido.url,
              cabecalhos: JSON.stringify(Object.fromEntries(new Headers(pedido.init?.headers))),
              corpo: corpo instanceof Blob ? await corpo.text() : String(corpo ?? ''),
            });
          })(),
        );
      }
    };
    const limparOriginal = rede.limpar;
    rede.limpar = () => {
      guardarPedidos();
      limparOriginal();
    };
    await sessaoDeGestos(user);
    await waitFor(() => expect(rede.envios.length).toBeGreaterThan(0));
    guardarPedidos();
    await Promise.all(leituras);
    const todos = guardados.filter((g) => g.url.endsWith('/public/jornada') || g.url.endsWith('/public/flags'));
    expect(todos.length).toBeGreaterThan(1);
    for (const valor of Object.values(DIGITADOS).flat()) {
      for (const g of todos) {
        expect(g.url, valor).not.toContain(valor);
        expect(g.cabecalhos, valor).not.toContain(valor);
        expect(g.corpo, valor).not.toContain(valor);
      }
    }
    const nomes = new Set<string>();
    for (const g of todos.filter((x) => x.url.endsWith('/public/jornada'))) {
      for (const evento of JSON.parse(g.corpo).eventos) {
        expect(Object.keys(evento).sort()).toEqual(['caminho', 'em', 'nome']);
        nomes.add(evento.nome);
      }
    }
    expect([...nomes].sort()).toEqual([...OS_12].sort());
  }, 90000);

  it('[C39] a flag e o lote só passam por fetch, e nunca pela instância api, pelo axios padrão, pelo XMLHttpRequest nem pela rota local', async () => {
    desinstalarRede();
    rede = instalarRede({ beacon: 'ausente' });
    const user = userEvent.setup();
    const axiosPadrao = vi.spyOn(axios, 'getAdapter');
    const xhr = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const local = vi.spyOn(rotas, 'responderRota');
    await sessaoDeGestos(user);
    await waitFor(() => expect(rede.envios.length).toBeGreaterThan(0));
    const urls = new Set(rede.historicoDeUrls);
    expect([...urls].sort()).toEqual(['https://api.teste/public/flags', 'https://api.teste/public/jornada']);
    expect(axiosPadrao).not.toHaveBeenCalled();
    expect(xhr).not.toHaveBeenCalled();
    expect(local).toHaveBeenCalled();
    expect(local.mock.calls.filter(([, caminho]) => String(caminho).startsWith('/public/'))).toEqual([]);
  }, 90000);
});

const CAUSAS: Array<[string, () => Rede | undefined]> = [
  ['a flag jornada-do-visitante desligada', () => instalarRede({ flag: 'desligada' })],
  ['a flag ausente da resposta', () => instalarRede({ flag: 'ausente' })],
  ['POST /public/flags com 500', () => instalarRede({ flag: '500' })],
  ['o fetch rejeitado', () => instalarRede({ flag: 'rejeita' })],
  ['o corpo da resposta que não é JSON', () => instalarRede({ flag: 'naoJson' })],
  ['NEXT_PUBLIC_API_GATEWAY_URL ausente', () => instalarRede({ base: null })],
  ['navigator.globalPrivacyControl true', () => definirGpc(true)],
];

describe('jornada da demo: desligada', () => {
  // Cada causa troca a rede falsa do beforeEach; a GPC só soma o sinal a uma rede ligada.
  it.each(CAUSAS)('[C8] com %s a demo não cria chave, não envia lote e não usa sendBeacon', async (_causa, causa) => {
    const user = userEvent.setup();
    desinstalarRede();
    const criada = causa();
    rede = criada ?? instalarRede();
    if (!criada) definirGpc(true);
    montarQuadro(`?visitante=${V}&visita=${S}`);
    await quadroPronto();
    await criarLead(user, { nome: 'Maria Teste' });
    await clicarEmConhecerOsPlanos(user, faixa());
    esconderPagina();
    await act(async () => {
      await new Promise((resolver) => setTimeout(resolver, 30));
    });
    expect(chavesDeJornada()).toEqual([]);
    expect(window.localStorage.getItem(CHAVE_VISITANTE)).toBeNull();
    expect(window.sessionStorage.getItem(CHAVE_VISITA)).toBeNull();
    expect(rede.beacon).not.toHaveBeenCalled();
    expect(rede.todosOsPedidos.filter((p) => p.url.endsWith('/public/jornada'))).toEqual([]);
  });

  it.each(CAUSAS)('[C9] com %s o quadro mostra os 10 leads e cria o card Maria Teste', async (_causa, causa) => {
    const user = userEvent.setup();
    desinstalarRede();
    const criada = causa();
    rede = criada ?? instalarRede();
    if (!criada) definirGpc(true);
    montarQuadro();
    await quadroPronto();
    for (const nome of LEADS_DE_EXEMPLO) expect(screen.getByText(nome)).toBeInTheDocument();
    await criarLead(user, { nome: 'Maria Teste', telefone: '11988887766', origem: 'Indicação' });
    expect(within(regiao('Novos Leads')).getByText('Maria Teste')).toBeInTheDocument();
  });
});

describe('jornada da demo: flag ainda não respondeu', () => {
  it('[C35] com a flag pendente nada é gravado nem enviado; ao responder true o primeiro lote leva aberta e lead_criado', async () => {
    const user = userEvent.setup();
    desinstalarRede();
    rede = instalarRede({ flag: 'pendente' });
    montarQuadro();
    await quadroPronto();
    await criarLead(user, { nome: 'Maria Teste' });
    expect(chavesDeJornada()).toEqual([]);
    expect(rede.todosOsPedidos.map((p) => p.url)).toEqual(['https://api.teste/public/flags']);

    await act(async () => {
      rede.responderFlag(true);
    });
    await waitFor(() => expect(rede.envios.length).toBe(1));
    expect((await rede.lotes())[0].eventos.map((e) => e.nome)).toEqual(['crm_demo_aberta', 'crm_demo_lead_criado']);
  });

  it('[C35] com a flag pendente respondendo false nada sai e nenhuma chave nasce', async () => {
    const user = userEvent.setup();
    desinstalarRede();
    rede = instalarRede({ flag: 'pendente' });
    montarQuadro();
    await quadroPronto();
    await criarLead(user, { nome: 'Maria Teste' });

    await act(async () => {
      rede.responderFlag(false);
      await new Promise((resolver) => setTimeout(resolver, 30));
    });
    esconderPagina();
    expect(rede.envios).toEqual([]);
    expect(chavesDeJornada()).toEqual([]);
  });

  // Cada clique no link, ao passar pelo document (depois do React, antes do window que o segura no
  // jsdom): se o link deixou o navegador sair e quantos sendBeacon já tinham saído.
  function observarSaidas() {
    const saidas: Array<{ sai: boolean; beacons: number }> = [];
    const anotar = (evento: Event) => {
      if (!(evento.target as HTMLElement | null)?.closest?.('a[href]')) return;
      saidas.push({ sai: !evento.defaultPrevented, beacons: rede.beacon.mock.calls.length });
    };
    document.addEventListener('click', anotar);
    return { saidas, parar: () => document.removeEventListener('click', anotar) };
  }

  async function quadroComAFlagPendente() {
    desinstalarRede();
    rede = instalarRede({ flag: 'pendente' });
    montarQuadro();
    await quadroPronto();
  }

  it('[C50] com a flag pendente, "Conhecer os planos" segura a saída até a flag responder true e sai depois do lote com aberta e planos', async () => {
    const user = userEvent.setup();
    await quadroComAFlagPendente();
    const { saidas, parar } = observarSaidas();
    await clicarEmConhecerOsPlanos(user, faixa());
    expect(saidas).toEqual([{ sai: false, beacons: 0 }]);

    await act(async () => {
      rede.responderFlag(true);
    });
    await waitFor(() => expect(saidas).toHaveLength(2));
    parar();
    expect(saidas[1]).toEqual({ sai: true, beacons: 1 });
    expect((await rede.lotes())[0].eventos.map((e) => e.nome)).toEqual(['crm_demo_aberta', 'crm_demo_planos']);
  });

  it('[C50] com a flag pendente respondendo false, "Conhecer os planos" sai sem enviar nada', async () => {
    const user = userEvent.setup();
    await quadroComAFlagPendente();
    const { saidas, parar } = observarSaidas();
    await clicarEmConhecerOsPlanos(user, faixa());
    await act(async () => {
      rede.responderFlag(false);
    });
    await waitFor(() => expect(saidas).toHaveLength(2));
    parar();
    expect(saidas).toEqual([{ sai: false, beacons: 0 }, { sai: true, beacons: 0 }]);
    expect(rede.envios).toEqual([]);
  });

  it('[C50] com a flag que não responde, "Conhecer os planos" segura a saída por 1000 ms e sai sem enviar', async () => {
    await quadroComAFlagPendente();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(AGORA);
    const { saidas, parar } = observarSaidas();
    fireEvent.click(within(faixa()).getByRole('link', { name: 'Conhecer os planos' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });
    expect(saidas).toEqual([{ sai: false, beacons: 0 }]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    parar();
    expect(saidas).toEqual([{ sai: false, beacons: 0 }, { sai: true, beacons: 0 }]);
    expect(rede.envios).toEqual([]);
  });

  it('[C50] com a flag pendente, um segundo clique durante a espera não sai nem emite outro crm_demo_planos', async () => {
    const user = userEvent.setup();
    await quadroComAFlagPendente();
    const { saidas, parar } = observarSaidas();
    await clicarEmConhecerOsPlanos(user, faixa());
    await clicarEmConhecerOsPlanos(user, faixa());
    await act(async () => {
      rede.responderFlag(true);
    });
    await waitFor(() => expect(saidas).toHaveLength(3));
    parar();
    expect(saidas.map((s) => s.sai)).toEqual([false, false, true]);
    expect(await rede.nomes()).toEqual(['crm_demo_aberta', 'crm_demo_planos']);
  });

  it('[C50] com a flag pendente, o clique com Ctrl (outra aba) não é segurado e o evento sai quando a flag responde true', async () => {
    const user = userEvent.setup();
    await quadroComAFlagPendente();
    const { saidas, parar } = observarSaidas();
    await user.keyboard('{Control>}');
    await clicarEmConhecerOsPlanos(user, faixa());
    await user.keyboard('{/Control}');
    expect(saidas).toEqual([{ sai: true, beacons: 0 }]);
    await act(async () => {
      rede.responderFlag(true);
    });
    await waitFor(() => expect(rede.envios.length).toBe(1));
    parar();
    expect(saidas).toHaveLength(1);
    expect(await rede.nomes()).toEqual(['crm_demo_aberta', 'crm_demo_planos']);
  });
});

describe('jornada da demo: falhas', () => {
  const FALHAS = [
    ['o fetch rejeitado', { beacon: 'ausente', envio: 'rejeita' }],
    ['o fetch com 500', { beacon: 'ausente', envio: '500' }],
    ['o sendBeacon devolvendo false', { beacon: 'false' }],
    ['o sendBeacon lançando erro', { beacon: 'lanca' }],
  ] as const;

  it.each(FALHAS)('[C37] com %s a demo segue, sem texto de erro nem retentativa', async (_nome, opcoes) => {
    const user = userEvent.setup();
    desinstalarRede();
    rede = instalarRede(opcoes);
    const erros: unknown[] = [];
    const registrar = (evento: Event | PromiseRejectionEvent) => erros.push(evento);
    window.addEventListener('error', registrar);
    window.addEventListener('unhandledrejection', registrar);
    await abrirQuadro();
    await criarLead(user, { nome: 'Maria Teste' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'Date'] });
    vi.setSystemTime(AGORA);
    esconderPagina();
    await vi.advanceTimersByTimeAsync(1000);
    const chamadasDoEnvio = () => rede.todosOsPedidos.filter((p) => p.url.endsWith('/public/jornada')).length;
    const depoisDoEnvio = chamadasDoEnvio();
    expect(depoisDoEnvio).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(60000);
    expect(chamadasDoEnvio()).toBe(depoisDoEnvio);
    expect(screen.getByText('Maria Teste')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(erros).toEqual([]);
    window.removeEventListener('error', registrar);
    window.removeEventListener('unhandledrejection', registrar);
  });

  const ARMAZENAMENTO = [
    ['localStorage.getItem lançando', 'getItem', 'local', new DOMException('negado', 'SecurityError')],
    ['localStorage.setItem lançando QuotaExceededError', 'setItem', 'local', new DOMException('cheio', 'QuotaExceededError')],
    ['sessionStorage.setItem lançando', 'setItem', 'sessao', new DOMException('negado', 'SecurityError')],
  ] as const;

  it.each(ARMAZENAMENTO)('[C38] com %s a jornada não envia e a demo abre', async (_nome, metodo, qual, erro) => {
    // Só as chaves da jornada falham: a demo guarda os dados dela por conta própria.
    const original = Storage.prototype[metodo];
    vi.spyOn(Storage.prototype, metodo).mockImplementation(function (this: Storage, chave: string, valor?: string) {
      const alvo = qual === 'local' ? window.localStorage : window.sessionStorage;
      if (this === alvo && (chave === CHAVE_VISITANTE || chave === CHAVE_VISITA)) throw erro;
      return (original as (c: string, v?: string) => unknown).call(this, chave, valor);
    } as never);
    montarQuadro();
    await quadroPronto();
    for (const nome of LEADS_DE_EXEMPLO) expect(screen.getByText(nome)).toBeInTheDocument();
    esconderPagina();
    await act(async () => {
      await new Promise((resolver) => setTimeout(resolver, 30));
    });
    expect(rede.envios).toEqual([]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('jornada da demo: fora da demo', () => {
  it('[C43] numa tela do CRM com login os gestos não chamam flag nem jornada e não criam chave', async () => {
    const user = userEvent.setup();
    // A demo abriu antes, na mesma carga (flag ligada, ids válidos): sair dela desliga a jornada.
    const demo = await abrirQuadro(`?visitante=${V}&visita=${S}`);
    demo.unmount();
    window.localStorage.clear();
    window.sessionStorage.clear();
    rede.limpar();

    // Fora de /demo o `api` usa o adaptador padrão do axios; aqui ele devolve o módulo local.
    vi.spyOn(axios, 'getAdapter').mockReturnValue((config) => responderPelaDemo(config));
    nav.pathname = '/kanban';
    window.history.pushState({}, '', `/kanban?visitante=${V}&visita=${S}`);
    const sessao = { email: 'dono@exemplo.com', token: 'tk', tenantId: 'demo-tenant', tenantName: 'Clínica', role: 'GlobalAdmin' };
    useAuthStore.setState({ session: sessao as never, isAuthenticated: true });
    render(
      <TenantProvider>
        <AcessosProvider>
          <KanbanDoCrm />
        </AcessosProvider>
      </TenantProvider>,
    );
    await quadroPronto();

    await criarLead(user, { nome: 'Maria Teste' });
    await arrastar('demo-lead-02', 'NOVO', 'ATENDIMENTO');
    await fecharFicha(user);
    await abrirFicha(user, 'Mariana Costa');
    esconderPagina();
    await act(async () => {
      await new Promise((resolver) => setTimeout(resolver, 30));
    });

    expect(rede.todosOsPedidos).toEqual([]);
    expect(rede.beacon).not.toHaveBeenCalled();
    expect(chavesDeJornada()).toEqual([]);

    // Voltar à demo na mesma carga: o que o visitante fez nas telas com login não ficou na fila.
    cleanup();
    useAuthStore.setState({ session: null, isAuthenticated: false });
    montarQuadro();
    await quadroPronto();
    esconderPagina();
    expect(await rede.nomes()).toEqual([]);
  }, 60000);
});
