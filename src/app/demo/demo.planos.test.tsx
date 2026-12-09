import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthGuard from '@/components/AuthGuard';
import api, { FlagsService } from '@/services/api';
import { useAuthStore } from '@/store/authStore';
import DemoLayout, { metadata as metadadosDoLayout } from './layout';
import DemoPage from './page';
import ConfiguracoesDaDemo from './configuracoes/page';
import * as moduloConfiguracoes from './configuracoes/page';

// spec crm-demonstracao, S5: a demo leva aos planos e mostra as integrações desligadas.
// Os testes montam as páginas reais sob /demo e não mocam @/services/api.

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

const AVISO = 'Você está numa demonstração. O que você cadastrar fica só neste navegador e é apagado 7 dias depois do seu último acesso.';
const TEXTO_AGENDA = 'Na versão completa, o CRM leva seus agendamentos para o seu Google Agenda e avisa quando o horário já está ocupado.';
const TEXTO_ADS = 'Na versão completa, o CRM avisa o Google Ads de cada venda, para seus anúncios encontrarem mais clientes como os seus.';

function abrirQuadro() {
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

function abrirConfiguracoes() {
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

async function abrirFicha(user: ReturnType<typeof userEvent.setup>, nome: string) {
  const card = screen.getByText(nome).closest('article, li, div.group, div[class*="rounded"]') as HTMLElement;
  const botoes = within(card).queryAllByRole('button', { name: 'Editar lead' });
  const botao = botoes.length ? botoes[0] : card.parentElement && within(card.parentElement).getByRole('button', { name: 'Editar lead' });
  await user.click(botao as HTMLElement);
  return screen.findByRole('dialog', { name: 'Ficha do lead' });
}

const faixa = () => screen.getByRole('group', { name: 'Aviso da demonstração' });

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  useAuthStore.setState({ session: null, isAuthenticated: false });
  dnd.onDragEnd = null;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('demonstração do CRM, S5: faixa e planos', () => {
  it('[C59] /demo mostra a faixa com o aviso e o botão "Conhecer os planos"', async () => {
    abrirQuadro();
    await quadroPronto();
    expect(within(faixa()).getByText(AVISO)).toBeInTheDocument();
    expect(within(faixa()).getByRole('link', { name: 'Conhecer os planos' })).toBeInTheDocument();
  });

  it('[C59] /demo/configuracoes mostra a faixa com o aviso e o botão "Conhecer os planos"', async () => {
    abrirConfiguracoes();
    expect(await screen.findByRole('heading', { name: /Configurações/ })).toBeInTheDocument();
    expect(within(faixa()).getByText(AVISO)).toBeInTheDocument();
    expect(within(faixa()).getByRole('link', { name: 'Conhecer os planos' })).toBeInTheDocument();
  });

  it('[C60] "Conhecer os planos" é um link para https://unumpeople.app/crm#plano sem target="_blank"', async () => {
    abrirQuadro();
    await quadroPronto();
    const link = within(faixa()).getByRole('link', { name: 'Conhecer os planos' });
    expect(link).toHaveAttribute('href', 'https://unumpeople.app/crm#plano');
    expect(link).not.toHaveAttribute('target', '_blank');
  });
});

describe('demonstração do CRM, S5: configurações', () => {
  it('[C61] /demo/configuracoes mostra as abas Google Ads e Google Agenda e não mostra Minha conta nem Equipe', async () => {
    abrirConfiguracoes();
    const abas = await screen.findByRole('tablist', { name: 'Configurações' });
    expect(await within(abas).findByRole('tab', { name: /Google Ads/ })).toBeInTheDocument();
    expect(within(abas).getByRole('tab', { name: /Google Agenda/ })).toBeInTheDocument();
    expect(within(abas).queryByRole('tab', { name: /Minha Conta/i })).not.toBeInTheDocument();
    expect(within(abas).queryByRole('tab', { name: /Equipe/i })).not.toBeInTheDocument();
  });

  it('[C62] a aba Google Agenda mostra o texto da versão completa e "Conhecer os planos", sem botão de conectar', async () => {
    const user = userEvent.setup();
    abrirConfiguracoes();
    await user.click(await screen.findByRole('tab', { name: /Google Agenda/ }));
    const painel = screen.getByRole('tabpanel');
    expect(within(painel).getByText(TEXTO_AGENDA)).toBeInTheDocument();
    expect(within(painel).getByRole('link', { name: 'Conhecer os planos' })).toHaveAttribute('href', 'https://unumpeople.app/crm#plano');
    expect(within(painel).queryByRole('button', { name: /conectar/i })).not.toBeInTheDocument();
    expect(within(painel).queryByRole('link', { name: /conectar/i })).not.toBeInTheDocument();
  });

  it('[C63] a aba Google Ads mostra o texto da versão completa e "Conhecer os planos", sem botão de conectar', async () => {
    const user = userEvent.setup();
    abrirConfiguracoes();
    await user.click(await screen.findByRole('tab', { name: /Google Ads/ }));
    const painel = screen.getByRole('tabpanel');
    expect(within(painel).getByText(TEXTO_ADS)).toBeInTheDocument();
    expect(within(painel).getByRole('link', { name: 'Conhecer os planos' })).toHaveAttribute('href', 'https://unumpeople.app/crm#plano');
    expect(within(painel).queryByRole('button', { name: /conectar/i })).not.toBeInTheDocument();
    expect(within(painel).queryByRole('link', { name: /conectar/i })).not.toBeInTheDocument();
  });
});

describe('demonstração do CRM, S5: integrações desligadas nas telas', () => {
  it('[C64] no formulário da consulta, com as flags de D13, o lugar de "Adicionar ao Google Agenda" mostra o texto da aba Google Agenda e não tem caixa de marcar', async () => {
    const user = userEvent.setup();
    abrirQuadro();
    await quadroPronto();
    // Sem trocar as flags: o visitante arrasta para Agendados e a ficha abre na consulta.
    await act(async () => {
      await dnd.onDragEnd!({ type: 'DEFAULT', draggableId: 'demo-lead-01', source: { droppableId: 'NOVO', index: 0 }, destination: { droppableId: 'AGENDADO', index: 0 } });
    });
    const formulario = await screen.findByRole('dialog', { name: 'Nova atividade' });
    expect(within(formulario).getByText(TEXTO_AGENDA)).toBeInTheDocument();
    expect(within(formulario).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(within(formulario).queryByText(/Adicionar ao Google Agenda|Sincronizar com o Google Calendar/)).not.toBeInTheDocument();
    await user.click(within(formulario).getByRole('button', { name: /Fechar|Cancelar/ }));

    // O mesmo formulário aberto pelo botão "Nova atividade" da ficha, em outro lead.
    const ficha = await screen.findByRole('dialog', { name: 'Ficha do lead' });
    await user.click(within(ficha).getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ficha do lead' })).not.toBeInTheDocument());
    const outra = await abrirFicha(user, 'Paulo Henrique Souza');
    await user.click(within(outra).getByRole('tab', { name: 'Atividades' }));
    await user.click(within(outra).getByRole('button', { name: 'Nova atividade' }));
    const segundo = await screen.findByRole('dialog', { name: 'Nova atividade' });
    expect(within(segundo).getByText(TEXTO_AGENDA)).toBeInTheDocument();
    expect(within(segundo).queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('[C64] no modal de agendar o lugar de "Adicionar ao Google Agenda" mostra o texto da aba Google Agenda e não tem caixa de marcar', async () => {
    // O modal de agendar só aparece sem a flag de atividades (D13 a deixa ligada): a leitura das
    // flags é trocada só aqui, e o módulo local continua respondendo as rotas.
    const flags = { 'crm-adiar': true, 'crm-agendamento': true, 'crm-interacoes': true, 'crm-funil-editavel': true, 'crm-atividades': false, 'crm-google-agenda': false };
    vi.spyOn(FlagsService, 'get').mockResolvedValue(flags);
    abrirQuadro();
    await quadroPronto();
    await act(async () => {
      await dnd.onDragEnd!({ type: 'DEFAULT', draggableId: 'demo-lead-01', source: { droppableId: 'NOVO', index: 0 }, destination: { droppableId: 'AGENDADO', index: 0 } });
    });
    const modal = await screen.findByRole('dialog', { name: /agend/i });
    expect(within(modal).getByText(TEXTO_AGENDA)).toBeInTheDocument();
    expect(within(modal).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(within(modal).queryByText('Adicionar ao Google Agenda')).not.toBeInTheDocument();
  });

  it('[C65] na ficha de um lead agendado não aparece nenhum controle do Google Agenda', async () => {
    const user = userEvent.setup();
    abrirQuadro();
    await quadroPronto();
    const ficha = await abrirFicha(user, 'Paulo Henrique Souza');
    await user.click(within(ficha).getByRole('tab', { name: 'Atividades' }));
    await within(ficha).findByText(/Consulta/);
    expect(within(ficha).queryByText(/Abrir evento/)).not.toBeInTheDocument();
    expect(within(ficha).queryByText(/Na agenda/)).not.toBeInTheDocument();
    expect(within(ficha).queryByText(/Adicionar à agenda/)).not.toBeInTheDocument();
    expect(within(ficha).queryByText(/Google (Agenda|Calendar)/)).not.toBeInTheDocument();
    expect(within(ficha).queryByText(/Sincronizar/)).not.toBeInTheDocument();
  });

  it('[C66] na ficha de um lead com venda o lugar da situação no Google Ads mostra o texto da aba Google Ads', async () => {
    const user = userEvent.setup();
    abrirQuadro();
    await quadroPronto();
    const ficha = await abrirFicha(user, 'Carlos Eduardo Pires');
    await user.click(within(ficha).getByRole('tab', { name: 'Vendas' }));
    const venda = await within(ficha).findByRole('article', { name: /Venda R\$/ });
    expect(within(venda).getByText(TEXTO_ADS)).toBeInTheDocument();
  });
});

describe('demonstração do CRM, S5: indexação e flags', () => {
  it('[C67] /demo e /demo/configuracoes saem com robots { index: false, follow: false }', () => {
    expect(metadadosDoLayout.robots).toEqual({ index: false, follow: false });
    // /demo/configuracoes herda o layout: a página não pode trocar os metadados.
    expect((moduloConfiguracoes as Record<string, unknown>).metadata).toBeUndefined();
    expect((moduloConfiguracoes as Record<string, unknown>).generateMetadata).toBeUndefined();
  });

  it('[C68] GET /me/flags na demo devolve true para 5 flags e false para crm-google-agenda', async () => {
    abrirQuadro();
    await quadroPronto();
    const { flags } = (await api.get('/me/flags')).data as { flags: Record<string, boolean> };
    for (const flag of ['crm-adiar', 'crm-agendamento', 'crm-atividades', 'crm-funil-editavel', 'crm-interacoes']) expect(flags[flag]).toBe(true);
    expect(flags['crm-google-agenda']).toBe(false);
  });
});
