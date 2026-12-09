import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthGuard from '@/components/AuthGuard';
import { CHAVE_DA_DEMO, esquecerMemoriaDaDemo, gravarDemo } from '@/demo/armazenamento';
import { criarDadosDeExemplo } from '@/demo/exemplo';
import { useAuthStore } from '@/store/authStore';
import DemoLayout from './layout';
import DemoPage from './page';

// spec crm-demonstracao, S4: recomeçar, armazenamento indisponível, limite de leads e outra aba,
// com a página real montada sob /demo. Não mocam @/services/api.

const nav = vi.hoisted(() => ({ pathname: '/demo', params: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => nav.params,
}));
vi.mock('@/lib/pkce', () => ({ redirectToHostedUI: vi.fn(async () => {}), logoutFromHostedUI: vi.fn() }));
vi.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children }: any) => <div>{children}</div>,
  Droppable: ({ children }: any) => children({ draggableProps: {}, innerRef: vi.fn(), droppableProps: {}, placeholder: null }, {}),
  Draggable: ({ children }: any) => children({ draggableProps: {}, innerRef: vi.fn(), dragHandleProps: {} }, {}),
}));
vi.mock('xlsx', () => ({ utils: {}, writeFile: vi.fn() }));

const MENSAGEM_SEM_ARMAZENAMENTO = 'Seus testes não ficam salvos neste navegador.';
const MENSAGEM_DO_LIMITE = 'A demonstração aceita até 200 leads. Use Recomeçar demonstração para limpar.';

function abrir() {
  window.history.pushState({}, '', '/demo');
  return render(
    <AuthGuard>
      <DemoLayout>
        <DemoPage />
      </DemoLayout>
    </AuthGuard>,
  );
}

async function quadroPronto() {
  await screen.findByText('Mariana Costa');
  await waitFor(() => expect(screen.queryByText(/Sincronizando/i)).not.toBeInTheDocument());
}

async function criarLeadPelaTela(user: ReturnType<typeof userEvent.setup>, nome: string) {
  await user.click(screen.getByRole('button', { name: /Menu Principal/i }));
  await user.click(screen.getAllByText('Novo Lead Manual')[0]);
  await screen.findByRole('heading', { name: /Novo Lead Manual/i });
  await user.type(screen.getByLabelText(/Nome/i), nome);
  await user.type(screen.getByLabelText(/WhatsApp/i), '11988887766');
  await user.click(screen.getByRole('button', { name: /Criar Lead/i }));
}

const botaoRecomecar = () => screen.getByRole('button', { name: 'Recomeçar demonstração' });

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  esquecerMemoriaDaDemo();
  useAuthStore.setState({ session: null, isAuthenticated: false });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('demonstração do CRM, S4', () => {
  it('[C51] Recomeçar demonstração com confirmação troca os dados do visitante pelos 10 leads de exemplo', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    abrir();
    await quadroPronto();
    await criarLeadPelaTela(user, 'Visitante Teste');
    await screen.findByText('Visitante Teste');

    await user.click(botaoRecomecar());

    await waitFor(() => expect(screen.queryByText('Visitante Teste')).not.toBeInTheDocument());
    expect(await screen.findByText('Mariana Costa')).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(CHAVE_DA_DEMO) as string).leads).toHaveLength(10);
  });

  it('[C52] Recomeçar demonstração com cancelamento deixa os dados do visitante iguais', async () => {
    const user = userEvent.setup();
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(false);
    abrir();
    await quadroPronto();
    await criarLeadPelaTela(user, 'Visitante Teste');
    await screen.findByText('Visitante Teste');
    const antes = window.localStorage.getItem(CHAVE_DA_DEMO);

    await user.click(botaoRecomecar());

    expect(confirmar).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Visitante Teste')).toBeInTheDocument();
    expect(window.localStorage.getItem(CHAVE_DA_DEMO)).toBe(antes);
  });

  it('[C53] com setItem lançando QuotaExceededError a demo abre, aceita criar um lead na memória e mostra o aviso', async () => {
    const user = userEvent.setup();
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, chave: string, valor: string) {
      if (chave === CHAVE_DA_DEMO) throw new DOMException('cheio', 'QuotaExceededError');
      setItem.call(this, chave, valor);
    });
    abrir();
    await quadroPronto();
    await criarLeadPelaTela(user, 'Só na Aba');
    expect(await screen.findByText('Só na Aba')).toBeInTheDocument();
    expect(await screen.findByText(MENSAGEM_SEM_ARMAZENAMENTO)).toBeInTheDocument();
  });

  it('[C53] com o acesso a localStorage lançando erro a demo abre com os leads de exemplo e mostra o aviso', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('negado', 'SecurityError');
    });
    abrir();
    await quadroPronto();
    expect(await screen.findByText(MENSAGEM_SEM_ARMAZENAMENTO)).toBeInTheDocument();
  });

  it('[C53] com o armazenamento funcionando o aviso não aparece', async () => {
    abrir();
    await quadroPronto();
    expect(screen.queryByText(MENSAGEM_SEM_ARMAZENAMENTO)).not.toBeInTheDocument();
  });

  it('[C55] com 200 leads criar pela tela é recusado com a mensagem do limite e o lead não aparece', async () => {
    const user = userEvent.setup();
    const dados = criarDadosDeExemplo();
    while (dados.leads.length < 200) dados.leads.push({ ...dados.leads[0], id: `extra-${dados.leads.length}`, nome: `Extra ${dados.leads.length}` });
    gravarDemo(dados);
    const alerta = vi.spyOn(window, 'alert').mockImplementation(() => {});
    abrir();
    await screen.findByText('Mariana Costa');

    await criarLeadPelaTela(user, 'Duzentos e Um');

    await waitFor(() => expect(alerta).toHaveBeenCalledWith(MENSAGEM_DO_LIMITE));
    expect(screen.queryByText('Duzentos e Um')).not.toBeInTheDocument();
  }, 30000);

  it('[C56] um evento storage da chave da demo vindo de outra aba faz o quadro mostrar o lead gravado lá, sem recarregar', async () => {
    abrir();
    await quadroPronto();
    expect(screen.queryByText('Lead da Outra Aba')).not.toBeInTheDocument();

    const dados = criarDadosDeExemplo();
    dados.leads.push({ ...dados.leads[0], id: 'outra-aba', nome: 'Lead da Outra Aba', status: 'NOVO' });
    window.localStorage.setItem(CHAVE_DA_DEMO, JSON.stringify(dados));
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: CHAVE_DA_DEMO, newValue: JSON.stringify(dados) }));
    });

    expect(await screen.findByText('Lead da Outra Aba')).toBeInTheDocument();
  });

  it('[C69] um evento storage de outra aba que só muda o último acesso não remonta as telas desta aba', async () => {
    abrir();
    await quadroPronto();
    const antes = window.localStorage.getItem(CHAVE_DA_DEMO) as string;
    const gravacoes = vi.spyOn(Storage.prototype, 'setItem');
    const depois = JSON.stringify({ ...JSON.parse(antes), ultimo_acesso: '2030-01-01T00:00:00.000Z' });
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: CHAVE_DA_DEMO, oldValue: antes, newValue: depois }));
    });
    await new Promise((resolver) => setTimeout(resolver, 50));
    expect(gravacoes).not.toHaveBeenCalled();
    expect(screen.getByText('Mariana Costa')).toBeInTheDocument();
  });
});
