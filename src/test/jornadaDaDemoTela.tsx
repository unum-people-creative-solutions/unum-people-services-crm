import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, vi } from 'vitest';
import AuthGuard from '@/components/AuthGuard';
import { useAuthStore } from '@/store/authStore';
import { esquecerMemoriaDaDemo } from '@/demo/armazenamento';
import { reiniciarJornadaParaTeste } from '@/demo/jornada';
import { definirVisibilidade, desinstalarRede, instalarRede, esconderPagina, type Rede } from '@/test/jornadaDaDemo';
import DemoLayout from '@/app/demo/layout';
import DemoPage from '@/app/demo/page';
import ConfiguracoesDaDemo from '@/app/demo/configuracoes/page';

// Apoio das duas partes de demo.jornada (plano crm-demonstracao-jornada): a demo montada sob /demo
// como as páginas reais, a rede falsa, o relógio e o clique no window. Cada teste chama
// `prepararJornada` antes e `encerrarJornada` depois; quem troca a rede no meio usa `ligarRede`.
// Relógio: só `Date` é falso (2026-12-09 12:00 em Brasília).

export const nav = { pathname: '/demo', params: new URLSearchParams() };
export const dnd = { onDragEnd: null as null | ((r: unknown) => Promise<void> | void) };
export const AGORA = new Date('2026-12-09T12:00:00-03:00');
export type Usuario = ReturnType<typeof userEvent.setup>;

// `let` exportado só é lido de fora: a troca de rede passa por `ligarRede`.
export let rede: Rede;
// O que `sendBeacon` já tinha recebido quando cada clique chegou ao window.
export let beaconsNoClique: number[] = [];

export function ligarRede(nova: Rede) {
  rede = nova;
}

export function esvaziarBeaconsNoClique() {
  beaconsNoClique = [];
}

export function montarQuadro(busca = '') {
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

export function montarConfiguracoes() {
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

export async function quadroPronto() {
  await screen.findByText('Mariana Costa');
  await waitFor(() => expect(screen.queryByText(/Sincronizando/i)).not.toBeInTheDocument());
}

// Abre o quadro, espera o lote da abertura sair e zera o que a rede guardou.
export async function abrirQuadro(busca = '') {
  const tela = montarQuadro(busca);
  await quadroPronto();
  await waitFor(() => expect(rede.envios.length).toBeGreaterThan(0));
  rede.limpar();
  return tela;
}

// `esperarOLote`: só na primeira abertura da carga o lote de crm_demo_aberta sai; numa segunda tela
// da mesma carga (o visitante troca de página) não há lote novo para esperar.
export async function abrirConfiguracoes(esperarOLote = true) {
  const tela = montarConfiguracoes();
  await screen.findByRole('tablist', { name: 'Configurações' });
  if (esperarOLote) {
    await waitFor(() => expect(rede.envios.length).toBeGreaterThan(0));
    rede.limpar();
  }
  return tela;
}

export const regiao = (nome: string) => screen.getByRole('region', { name: nome });
export const faixa = () => screen.getByRole('group', { name: 'Aviso da demonstração' });

export function cartaoDe(nome: string): HTMLElement {
  return screen.getByText(nome).closest('article, li, div.group, div[class*="rounded"]') as HTMLElement;
}

export async function abrirFicha(user: Usuario, nome: string) {
  const card = cartaoDe(nome);
  const botoes = within(card).queryAllByRole('button', { name: 'Editar lead' });
  const botao = botoes.length ? botoes[0] : card.parentElement && within(card.parentElement).getByRole('button', { name: 'Editar lead' });
  await user.click(botao as HTMLElement);
  return screen.findByRole('dialog', { name: 'Ficha do lead' });
}

export async function fecharFicha(user: Usuario) {
  const ficha = screen.queryByRole('dialog', { name: 'Ficha do lead' });
  if (!ficha) return;
  await user.click(within(ficha).getByRole('button', { name: 'Fechar' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ficha do lead' })).not.toBeInTheDocument());
}

export async function arrastar(leadId: string, de: string, para: string, indices: [number, number] = [0, 0]) {
  await act(async () => {
    await dnd.onDragEnd!({ type: 'DEFAULT', draggableId: leadId, source: { droppableId: de, index: indices[0] }, destination: { droppableId: para, index: indices[1] } });
  });
}

export async function abrirNovoLead(user: Usuario) {
  await user.click(screen.getByRole('button', { name: /Menu Principal/i }));
  await user.click(screen.getAllByText('Novo Lead Manual')[0]);
  await screen.findByRole('heading', { name: /Novo Lead Manual/i });
}

export async function criarLead(user: Usuario, campos: { nome: string; telefone?: string; email?: string; cpf?: string; origem?: string }) {
  await abrirNovoLead(user);
  await user.type(screen.getByLabelText(/Nome/i), campos.nome);
  await user.type(screen.getByLabelText(/WhatsApp/i), campos.telefone ?? '11988887766');
  if (campos.email) await user.type(screen.getByLabelText(/E-mail/i), campos.email);
  if (campos.cpf) await user.type(screen.getByLabelText(/CPF/i), campos.cpf);
  if (campos.origem) await user.selectOptions(screen.getByLabelText('Origem'), campos.origem);
  await user.click(screen.getByRole('button', { name: /Criar Lead/i }));
  await within(regiao('Novos Leads')).findByText(campos.nome);
}

export async function registrarHistorico(user: Usuario, ficha: HTMLElement, texto: string) {
  await user.click(within(ficha).getByRole('tab', { name: 'Histórico' }));
  await user.click(within(ficha).getByRole('button', { name: 'Novo registro' }));
  const modal = await screen.findByRole('dialog', { name: 'Novo registro' });
  await user.selectOptions(within(modal).getByRole('combobox', { name: 'Tipo' }), 'nota');
  await user.type(within(modal).getByRole('textbox', { name: 'Texto' }), texto);
  await user.click(within(modal).getByRole('button', { name: 'Registrar' }));
  await within(ficha).findByText(texto);
}

export async function criarAtividade(user: Usuario, ficha: HTMLElement, tipo: 'ligar' | 'consulta', descricao: string) {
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

export async function registrarVenda(user: Usuario, cliente: string, digitado: string) {
  await user.click(screen.getByRole('button', { name: /Menu Principal/i }));
  await user.click(screen.getAllByText('Registrar Nova Venda')[0]);
  await user.type(screen.getByPlaceholderText(/Pesquisar cliente/i), cliente.slice(0, 4));
  await user.click(await screen.findByRole('button', { name: new RegExp(cliente, 'i') }));
  await user.type(screen.getByPlaceholderText('0,00'), digitado);
  fireEvent.change(document.getElementById('new-sale-date') as HTMLElement, { target: { value: '2026-12-15' } });
  await user.click(screen.getByRole('button', { name: /confirmar venda/i }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /confirmar venda/i })).not.toBeInTheDocument());
}

export async function salvarFunilComProposta(user: Usuario) {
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

export async function abrirAbaDeConfiguracoes(user: Usuario, aba: 'Google Agenda' | 'Google Ads') {
  await user.click(await screen.findByRole('tab', { name: new RegExp(aba) }));
}

export const clicarEmConhecerOsPlanos = (user: Usuario, dentro: HTMLElement) => user.click(within(dentro).getByRole('link', { name: 'Conhecer os planos' }));

// O que o visitante já fez para chegar ao gesto não conta: sai o que está na fila e a rede zera.
export function zerar() {
  esconderPagina();
  rede.limpar();
}

// Sai o que ficou na fila e devolve os eventos que a rede recebeu desde o último `rede.limpar()`.
export async function eventosEnviados() {
  esconderPagina();
  return (await rede.eventos()).map(({ nome, caminho }) => ({ nome, caminho }));
}

export const so = (nome: string) => ({ nome, caminho: '/demo' });

function aoChegarAoWindow(evento: Event) {
  beaconsNoClique.push(rede.beacon.mock.calls.length);
  // O link sai da demo: o jsdom não navega, e o teste só olha o que já tinha saído.
  if ((evento.target as HTMLElement | null)?.closest?.('a[href]')) evento.preventDefault();
}


export function prepararJornada() {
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
}

export function encerrarJornada() {
  window.removeEventListener('click', aoChegarAoWindow);
  cleanup();
  vi.useRealTimers();
  desinstalarRede();
  vi.restoreAllMocks();
  useAuthStore.setState({ session: null, isAuthenticated: false });
}
