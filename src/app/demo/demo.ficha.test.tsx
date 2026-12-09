import axios from 'axios';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthGuard from '@/components/AuthGuard';
import api, { FlagsService } from '@/services/api';
import { useAuthStore } from '@/store/authStore';
import DemoLayout from './layout';
import DemoPage from './page';

// spec crm-demonstracao, S2: a ficha, as vendas e as atividades montadas sob /demo, respondidas
// pelo módulo local. Os testes montam a página real e não mocam @/services/api.
// Relógio: só `Date` é falso (2026-12-09 12:00 em Brasília, quarta-feira).

const nav = vi.hoisted(() => ({ pathname: '/demo', params: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => nav.params,
}));

vi.mock('@/lib/pkce', () => ({
  redirectToHostedUI: vi.fn(async () => {}),
  logoutFromHostedUI: vi.fn(),
}));

// O jsdom não tem layout para arrastar: o teste chama o onDragEnd que a página entrega.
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

function abrir() {
  nav.pathname = '/demo';
  window.history.pushState({}, '', '/demo');
  return render(
    <AuthGuard>
      <DemoLayout>
        <DemoPage />
      </DemoLayout>
    </AuthGuard>,
  );
}

const regiao = (nome: string) => screen.getByRole('region', { name: nome });

async function quadroPronto() {
  await screen.findByText('Mariana Costa');
  await waitFor(() => expect(screen.queryByText(/Sincronizando/i)).not.toBeInTheDocument());
}

function cartaoDe(nome: string): HTMLElement {
  return screen.getByText(nome).closest('article, li, div.group, div[class*="rounded"]') as HTMLElement;
}

async function abrirFicha(user: ReturnType<typeof userEvent.setup>, nome: string) {
  const card = cartaoDe(nome);
  const botoes = within(card).queryAllByRole('button', { name: 'Editar lead' });
  const botao = botoes.length ? botoes[0] : card.parentElement && within(card.parentElement).getByRole('button', { name: 'Editar lead' });
  await user.click(botao as HTMLElement);
  return screen.findByRole('dialog', { name: 'Ficha do lead' });
}

async function abrirAba(user: ReturnType<typeof userEvent.setup>, ficha: HTMLElement, aba: 'Histórico' | 'Atividades' | 'Vendas') {
  await user.click(within(ficha).getByRole('tab', { name: aba }));
}

async function fecharFicha(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(screen.getByRole('dialog', { name: 'Ficha do lead' })).getByRole('button', { name: 'Fechar' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ficha do lead' })).not.toBeInTheDocument());
}

async function arrastar(leadId: string, de: string, para: string) {
  await act(async () => {
    await dnd.onDragEnd!({ type: 'DEFAULT', draggableId: leadId, source: { droppableId: de, index: 0 }, destination: { droppableId: para, index: 0 } });
  });
}

async function novaAtividade(user: ReturnType<typeof userEvent.setup>, ficha: HTMLElement, campos: { descricao: string; data: string; hora: string }) {
  await abrirAba(user, ficha, 'Atividades');
  await user.click(within(ficha).getByRole('button', { name: 'Nova atividade' }));
  const modal = await screen.findByRole('dialog', { name: 'Nova atividade' });
  await preencherAtividade(user, modal, campos);
  await user.click(within(modal).getByRole('button', { name: 'Registrar atividade' }));
}

async function preencherAtividade(user: ReturnType<typeof userEvent.setup>, modal: HTMLElement, campos: { descricao: string; data: string; hora: string }) {
  const descricao = within(modal).getByLabelText('Descrição');
  await user.clear(descricao);
  await user.type(descricao, campos.descricao);
  fireEvent.change(within(modal).getByLabelText('Data'), { target: { value: campos.data } });
  fireEvent.change(within(modal).getByLabelText('Hora'), { target: { value: campos.hora } });
}

async function faturamento(user: ReturnType<typeof userEvent.setup>): Promise<string> {
  const rotulo = screen.getByText('Faturamento');
  const caixa = rotulo.parentElement as HTMLElement;
  if (!/R\$\s[\d.]/.test(caixa.textContent ?? '')) await user.click(within(caixa).getByRole('button'));
  await waitFor(() => expect(caixa.textContent).toMatch(/R\$\s[\d.]/));
  return (caixa.textContent ?? '').replace('Faturamento', '').replace(/\s/g, ' ').trim();
}

async function registrarVendaPeloQuadro(user: ReturnType<typeof userEvent.setup>, cliente: string, valorDigitado: string, data: string) {
  await user.click(screen.getByRole('button', { name: /Menu Principal/i }));
  await user.click(screen.getAllByText('Registrar Nova Venda')[0]);
  const busca = screen.getByPlaceholderText(/Pesquisar cliente/i);
  await user.clear(busca);
  await user.type(busca, cliente.slice(0, 4));
  await user.click(await screen.findByRole('button', { name: new RegExp(cliente, 'i') }));
  await user.type(screen.getByPlaceholderText('0,00'), valorDigitado);
  fireEvent.change(document.getElementById('new-sale-date') as HTMLElement, { target: { value: data } });
  await user.click(screen.getByRole('button', { name: /confirmar venda/i }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /confirmar venda/i })).not.toBeInTheDocument());
}

// Deixa a recarga do quadro, disparada depois da gravação, terminar antes de ler o total.
const assentar = () => act(async () => { await new Promise((resolver) => setTimeout(resolver, 50)); });

async function abrirFiltros(user: ReturnType<typeof userEvent.setup>) {
  const botao = screen.getByRole('button', { name: /^Filtros/ });
  if (botao.getAttribute('aria-expanded') !== 'true') await user.click(botao);
}

async function adiarPeloCartao(user: ReturnType<typeof userEvent.setup>, nome: string) {
  await user.click(within(cartaoDe(nome)).getByRole('button', { name: 'Adiar' }));
  const dialogo = await screen.findByRole('dialog', { name: 'Adiar lead' });
  await user.click(within(dialogo).getByRole('button', { name: 'Amanhã' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Adiar lead' })).not.toBeInTheDocument());
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AGORA);
  useAuthStore.setState({ session: null, isAuthenticated: false });
  dnd.onDragEnd = null;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  useAuthStore.setState({ session: null, isAuthenticated: false });
});

describe('demonstração do CRM, S2: histórico e atividades na ficha', () => {
  it('[C24] a ficha de cada um dos 10 leads de exemplo mostra ao menos 1 item no histórico', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();
    const nomes = (await Promise.all(['NOVO', 'ATENDIMENTO', 'AGENDADO', 'GANHO', 'PERDIDO'].map(async (etapa) => (await api.get(`/leads?status=${etapa}`)).data as Array<{ nome: string }>)))
      .flat()
      .map((lead) => lead.nome);
    expect(nomes).toHaveLength(10);

    for (const nome of nomes) {
      const ficha = await abrirFicha(user, nome);
      await abrirAba(user, ficha, 'Histórico');
      const itens = await within(ficha).findAllByRole('article');
      expect(itens.length, nome).toBeGreaterThanOrEqual(1);
      await fecharFicha(user);
    }
  });

  it('[C26] registrar um item no histórico o mostra no topo, e o visitante o edita e o apaga', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    await abrirAba(user, ficha, 'Histórico');
    const antes = (await within(ficha).findAllByRole('article')).length;

    await user.click(within(ficha).getByRole('button', { name: 'Novo registro' }));
    const modal = await screen.findByRole('dialog', { name: 'Novo registro' });
    await user.selectOptions(within(modal).getByRole('combobox', { name: 'Tipo' }), 'ligacao');
    await user.type(within(modal).getByRole('textbox', { name: 'Texto' }), 'Confirmou o interesse');
    await user.click(within(modal).getByRole('button', { name: 'Registrar' }));

    await waitFor(() => expect(within(ficha).getAllByRole('article')).toHaveLength(antes + 1));
    expect(within(ficha).getAllByRole('article')[0]).toHaveTextContent('Confirmou o interesse');

    await user.click(within(within(ficha).getAllByRole('article')[0]).getByRole('button', { name: 'Editar' }));
    const edicao = within(ficha).getByRole('form', { name: 'Editar interação' });
    const texto = within(edicao).getByRole('textbox', { name: 'Texto' });
    await user.clear(texto);
    await user.type(texto, 'Confirmou e pediu o orçamento');
    await user.click(within(edicao).getByRole('button', { name: 'Salvar interação' }));
    await waitFor(() => expect(within(ficha).getAllByRole('article')[0]).toHaveTextContent('Confirmou e pediu o orçamento'));
    expect(within(ficha).getAllByRole('article')).toHaveLength(antes + 1);

    await user.click(within(within(ficha).getAllByRole('article')[0]).getByRole('button', { name: 'Apagar' }));
    await waitFor(() => expect(within(ficha).getAllByRole('article')).toHaveLength(antes));
    expect(within(ficha).queryByText('Confirmou e pediu o orçamento')).not.toBeInTheDocument();
  });

  it('[C27] criar, alterar, concluir e cancelar uma atividade mostra na ficha a atividade com a situação nova', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();
    const ficha = await abrirFicha(user, 'Mariana Costa');

    await novaAtividade(user, ficha, { descricao: 'Retornar a ligação', data: '2026-12-12', hora: '14:00' });
    const criada = await within(ficha).findByRole('article', { name: 'Consulta: Retornar a ligação' });
    expect(criada).toHaveTextContent('Status — Pendente');

    await user.click(within(criada).getByRole('button', { name: 'Editar' }));
    const edicao = await screen.findByRole('dialog', { name: 'Editar atividade' });
    await preencherAtividade(user, edicao, { descricao: 'Retorno remarcado', data: '2026-12-14', hora: '09:30' });
    await user.click(within(edicao).getByRole('button', { name: 'Salvar atividade' }));
    const alterada = await within(ficha).findByRole('article', { name: 'Consulta: Retorno remarcado' });
    expect(alterada).toHaveTextContent('Status — Pendente');
    expect(alterada).toHaveTextContent('seg 14/12 às 09:30');

    await user.click(within(alterada).getByRole('button', { name: 'Concluir' }));
    await waitFor(() => expect(within(ficha).getByRole('article', { name: 'Consulta: Retorno remarcado' })).toHaveTextContent('Status — Feita'));

    await novaAtividade(user, ficha, { descricao: 'Mandar o contrato', data: '2026-12-15', hora: '10:00' });
    const segunda = await within(ficha).findByRole('article', { name: 'Consulta: Mandar o contrato' });
    await user.click(within(segunda).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(within(ficha).getByRole('article', { name: 'Consulta: Mandar o contrato' })).toHaveTextContent('Status — Cancelada'));
  });
});

describe('demonstração do CRM, S2: agendar e adiar', () => {
  it('[C28] agendar um lead com data e hora no futuro põe o card em Agendados mostrando a data e a hora escolhidas', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();

    // Com a flag de atividades ligada (D13), mover para Agendados abre a ficha na consulta.
    await arrastar('demo-lead-01', 'NOVO', 'AGENDADO');
    const ficha = await screen.findByRole('dialog', { name: 'Ficha do lead' });
    const modal = await screen.findByRole('dialog', { name: 'Nova atividade' });
    await preencherAtividade(user, modal, { descricao: 'Primeira consulta', data: '2026-12-11', hora: '14:00' });
    await user.click(within(modal).getByRole('button', { name: 'Registrar atividade' }));
    await within(ficha).findByRole('article', { name: 'Consulta: Primeira consulta' });
    await fecharFicha(user);

    const agendados = regiao('Agendados');
    await within(agendados).findByText('Mariana Costa');
    expect(within(agendados).getByText('Mariana Costa').closest('div.group')).toHaveTextContent('Consulta sex 11/12 às 14:00');
    expect(within(regiao('Novos Leads')).queryByText('Mariana Costa')).not.toBeInTheDocument();
  });

  it('[C29] agendar em horário no passado é recusado com a mensagem do CRM com login e o lead não muda de etapa', async () => {
    const user = userEvent.setup();

    // Pela ficha (o caminho da demo, com a flag de atividades ligada): a consulta de 2 dias atrás sai da
    // janela de 1 hora da API e o módulo local a recusa como a API, com a mensagem da ficha.
    const primeira = abrir();
    await quadroPronto();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    await novaAtividade(user, ficha, { descricao: 'Consulta no passado', data: '2026-12-07', hora: '09:00' });
    expect(await within(await screen.findByRole('dialog', { name: 'Nova atividade' })).findByRole('alert')).toHaveTextContent('Atividade inválida: data.');
    expect(within(ficha).queryByRole('article', { name: 'Consulta: Consulta no passado' })).not.toBeInTheDocument();
    expect(((await api.get('/leads?status=NOVO')).data as Array<{ id: string }>).some((lead) => lead.id === 'demo-lead-01')).toBe(true);
    primeira.unmount();

    // O modal antigo de agendar só aparece sem a flag de atividades (D13 a deixa ligada na demo):
    // a leitura das flags é trocada só aqui, e o módulo local continua respondendo as rotas.
    const flags = { 'crm-adiar': true, 'crm-agendamento': true, 'crm-interacoes': true, 'crm-funil-editavel': true, 'crm-atividades': false, 'crm-google-agenda': false };
    vi.spyOn(FlagsService, 'get').mockResolvedValue(flags);
    abrir();
    await quadroPronto();
    await arrastar('demo-lead-01', 'NOVO', 'AGENDADO');
    const modal = await screen.findByRole('dialog', { name: /agend/i });
    fireEvent.change(within(modal).getByLabelText('Data'), { target: { value: '2026-12-09' } });
    fireEvent.change(within(modal).getByLabelText('Hora'), { target: { value: '11:00' } });
    await user.click(within(modal).getByRole('button', { name: 'Confirmar agendamento' }));

    expect(await within(modal).findByText('Escolha um horário a partir de agora.')).toBeInTheDocument();
    expect(((await api.get('/leads?status=AGENDADO')).data as Array<{ id: string }>).some((lead) => lead.id === 'demo-lead-01')).toBe(false);
  });

  it('[C31] adiar um lead para amanhã o põe no filtro Adiados com a data escolhida', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();

    await adiarPeloCartao(user, 'Rafael Lima');
    await waitFor(() => expect(within(regiao('Novos Leads')).queryByText('Rafael Lima')).not.toBeInTheDocument());

    await abrirFiltros(user);
    await user.click(screen.getByRole('button', { name: 'Adiados (1)' }));
    const cartao = await within(regiao('Novos Leads')).findByText('Rafael Lima');
    expect(cartao.closest('div.group')).toHaveTextContent('Retomar contato qui 10/12 às 09:00');
    expect(within(regiao('Novos Leads')).queryByText('Mariana Costa')).not.toBeInTheDocument();
  });
});

describe('demonstração do CRM, S2: vendas do mês', () => {
  it('[C33] registrar uma venda de R$ 100,00 com data no mês mostrado muda o total do mês de R$ X para R$ X + 100,00', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();
    expect(await faturamento(user)).toBe('R$ 1.650,00');

    await registrarVendaPeloQuadro(user, 'Mariana', '10000', '2026-12-15');

    await waitFor(async () => expect(await faturamento(user)).toBe('R$ 1.750,00'));
  });

  it('[C34] com o mês de dezembro de 2026: venda em 01/01/2027 não entra, em 31/12/2026 entra e em 30/11/2026 não entra', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();
    const inicial = await faturamento(user);

    await registrarVendaPeloQuadro(user, 'Mariana', '10000', '2027-01-01');
    await waitFor(async () => expect(((await api.get('/leads?view=sales&month=2027-01')).data as unknown[]).length).toBe(1));
    await assentar();
    expect(await faturamento(user)).toBe(inicial);

    await registrarVendaPeloQuadro(user, 'Rafael', '10000', '2026-12-31');
    await waitFor(async () => expect(await faturamento(user)).toBe('R$ 1.750,00'));

    await registrarVendaPeloQuadro(user, 'Beatriz', '10000', '2026-11-30');
    await waitFor(async () => expect(((await api.get('/leads?view=sales&month=2026-11')).data as unknown[]).length).toBe(1));
    await assentar();
    expect(await faturamento(user)).toBe('R$ 1.750,00');
  });
});

describe('demonstração do CRM, S2: recarregar', () => {
  it('[C35] depois de uma mudança da slice, recarregar mostra o item do histórico, a atividade, o agendamento, o adiamento e o total de vendas', async () => {
    const user = userEvent.setup();
    const primeira = abrir();
    await quadroPronto();

    // Cada mudança é a chamada que a tela faz; a leitura depois do recarregar é pela tela.
    await api.post('/leads/demo-lead-02/interacoes', { tipo: 'nota', texto: 'Pediu desconto' });
    await api.post('/leads/demo-lead-02/atividades', { tipo: 'tarefa', descricao: 'Enviar tabela de preços', vence_em: '2026-12-10T15:00:00Z' });
    await api.put('/leads/demo-lead-03', { status: 'AGENDADO' });
    await api.post('/leads/demo-lead-03/atividades', { tipo: 'consulta', descricao: 'Avaliação inicial', vence_em: '2026-12-11T17:00:00Z', duracao_min: 50 });
    await api.post('/leads/demo-lead-01/adiar', { vence_em: '2026-12-10T12:00:00Z' });
    await api.post('/leads/demo-lead-09/sales', { valor: 100, data: '2026-12-20', sem_mover: true });
    primeira.unmount();

    abrir();
    await screen.findByText('Rafael Lima');

    expect(await faturamento(user)).toBe('R$ 1.750,00');
    const cartaoAgendado = within(regiao('Agendados')).getByText('Beatriz Nogueira').closest('div.group');
    await waitFor(() => expect(cartaoAgendado).toHaveTextContent('Consulta sex 11/12 às 14:00'));
    expect(within(regiao('Novos Leads')).queryByText('Mariana Costa')).not.toBeInTheDocument();
    await abrirFiltros(user);
    expect(await screen.findByRole('button', { name: 'Adiados (1)' })).toBeInTheDocument();

    const ficha = await abrirFicha(user, 'Rafael Lima');
    await abrirAba(user, ficha, 'Histórico');
    expect((await within(ficha).findAllByRole('article'))[0]).toHaveTextContent('Pediu desconto');
    await abrirAba(user, ficha, 'Atividades');
    expect(within(ficha).getByRole('article', { name: 'Tarefa: Enviar tabela de preços' })).toHaveTextContent('Status — Pendente');
  });
});
