import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/services/api';
import { mensagemDeErro } from '@/services/api';
import leadDaApi from '@/services/__fixtures__/get-leads-lead-google-agenda.json';
import { CHAVE_DA_DEMO, gravarDemo, lerDemo, armazenamentoIndisponivel, esquecerMemoriaDaDemo, recomecarDemo } from './armazenamento';
import { criarDadosDeExemplo } from './exemplo';

// spec crm-demonstracao, S4: os dados da demo duram 7 dias e podem recomeçar.
// Relógio: só `Date` é falso. Fuso do vitest: America/Sao_Paulo.

const original = axios.defaults.adapter;
const rede = vi.fn(async (config: unknown) => ({ data: {}, status: 200, statusText: 'OK', headers: {}, config }));

const ETAPAS = ['NOVO', 'ATENDIMENTO', 'AGENDADO', 'GANHO', 'PERDIDO'] as const;
const DIA = 24 * 60 * 60 * 1000;
const MINUTO = 60 * 1000;

const relogio = (iso: string | number) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
};

async function todosOsLeads() {
  const porEtapa = await Promise.all(ETAPAS.map(async (e) => (await api.get(`/leads?status=${e}`)).data as Array<Record<string, any>>));
  return porEtapa.flat();
}

const nomes = async () => (await todosOsLeads()).map((lead) => lead.nome as string);

async function criar(nome: string) {
  return api.post('/leads', { nome, telefone: '11988887766' });
}

const INICIO = '2026-12-09T12:00:00-03:00';

beforeEach(() => {
  window.localStorage.clear();
  esquecerMemoriaDaDemo();
  rede.mockClear();
  axios.defaults.adapter = rede as never;
  window.history.pushState({}, '', '/demo');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  axios.defaults.adapter = original;
});

describe('validade e recomeço dos dados da demo', () => {
  it('[C47] voltar 1 dia e exatamente 7 dias depois do último acesso mostra os dados como o visitante deixou, e o último acesso conta também a visita só de leitura', async () => {
    for (const dias of [1, 7]) {
      window.localStorage.clear();
      relogio(INICIO);
      await criar('Visitante Fiel');
      relogio(new Date(INICIO).getTime() + dias * DIA);
      const lista = await nomes();
      expect(lista, `${dias} dia(s)`).toContain('Visitante Fiel');
      expect(lista.length).toBe(11);
    }

    // visita só de leitura 30 min depois da gravação, e volta 7 dias exatos depois da leitura
    window.localStorage.clear();
    relogio(INICIO);
    await criar('Visitante Fiel');
    const leitura = new Date(INICIO).getTime() + 30 * MINUTO;
    relogio(leitura);
    expect(await nomes()).toContain('Visitante Fiel');
    relogio(leitura + 7 * DIA);
    const lista = await nomes();
    expect(lista).toContain('Visitante Fiel');
    expect(lista.length).toBe(11);

    // e 1 minuto além de 7 dias depois dessa leitura, os dados voltam aos de exemplo
    window.localStorage.clear();
    relogio(INICIO);
    await criar('Visitante Antigo');
    relogio(leitura);
    await nomes();
    relogio(leitura + 7 * DIA + MINUTO);
    expect(await nomes()).not.toContain('Visitante Antigo');
  });

  it('[C48] voltar 7 dias e 1 minuto depois do último acesso troca os dados do visitante pelos 10 leads de exemplo', async () => {
    relogio(INICIO);
    await criar('Visitante Antigo');
    relogio(new Date(INICIO).getTime() + 7 * DIA + MINUTO);
    const lista = await nomes();
    expect(lista).not.toContain('Visitante Antigo');
    expect(lista.length).toBe(10);
    expect(lista).toContain('Mariana Costa');
  });

  it('[C49] depois de 8 dias, Agendados traz hoje e amanhã do dia da nova visita e Ganho traz vendas no mês dessa visita', async () => {
    relogio('2026-12-28T12:00:00-03:00');
    await criar('Visitante Antigo');
    relogio('2027-01-05T12:00:00-03:00');
    const agendados = (await api.get('/leads?status=AGENDADO')).data as Array<{ agendado_em: string }>;
    const dias = agendados.map((lead) => new Date(lead.agendado_em).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })).sort();
    expect(dias).toEqual(['2027-01-05', '2027-01-06']);
    for (const lead of agendados) expect(Date.parse(lead.agendado_em)).toBeGreaterThan(Date.now());
    const vendas = (await api.get('/leads?view=sales&month=2027-01')).data as unknown[];
    expect(vendas.length).toBe(2);
    expect(((await api.get('/leads?view=sales&month=2026-12')).data as unknown[]).length).toBe(0);
  });

  it('[C50] o prazo conta do último acesso: visitar no dia 5 e de novo no dia 10 mantém os dados do visitante', async () => {
    relogio(INICIO);
    await criar('Visitante Fiel');
    relogio(new Date(INICIO).getTime() + 5 * DIA);
    expect(await nomes()).toContain('Visitante Fiel');
    relogio(new Date(INICIO).getTime() + 10 * DIA);
    expect(await nomes()).toContain('Visitante Fiel');
  });

  it('[C51] recomeçar troca os dados do visitante pelos 10 leads de exemplo', async () => {
    await criar('Visitante');
    expect((await todosOsLeads()).length).toBe(11);
    recomecarDemo();
    const lista = await nomes();
    expect(lista.length).toBe(10);
    expect(lista).not.toContain('Visitante');
  });
});

describe('falhas do armazenamento', () => {
  it('[C53] com o acesso a localStorage lançando erro, e com setItem lançando QuotaExceededError, a demo abre com os dados de exemplo e aceita criar um lead na memória', async () => {
    const falhas: Array<() => void> = [
      () => {
        vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
          throw new DOMException('negado', 'SecurityError');
        });
      },
      () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          throw new DOMException('cheio', 'QuotaExceededError');
        });
      },
    ];
    for (const provocar of falhas) {
      vi.restoreAllMocks();
      window.localStorage.clear();
      esquecerMemoriaDaDemo();
      provocar();
      expect((await todosOsLeads()).length).toBe(10);
      expect((await criar('Na Memória')).status).toBe(201);
      const lista = await nomes();
      expect(lista).toContain('Na Memória');
      expect(lista.length).toBe(11);
      expect(armazenamentoIndisponivel()).toBe(true);
    }
  });
});

describe('dados ilegíveis', () => {
  it('[C54] com texto que não é JSON, com versao diferente e com JSON sem leads, a demo abre com os 10 leads de exemplo', async () => {
    const casos = [
      'isto não é json',
      JSON.stringify({ ...criarDadosDeExemplo(), versao: 99 }),
      JSON.stringify({ versao: 1, ultimo_acesso: new Date().toISOString() }),
    ];
    for (const texto of casos) {
      window.localStorage.setItem(CHAVE_DA_DEMO, texto);
      const lista = await nomes();
      expect(lista.length, texto.slice(0, 20)).toBe(10);
      expect(lista).toContain('Mariana Costa');
    }
  });
});

describe('limite de leads', () => {
  function comLeads(quantidade: number) {
    const dados = criarDadosDeExemplo();
    const base = dados.leads[0];
    while (dados.leads.length < quantidade) dados.leads.push({ ...base, id: `extra-${dados.leads.length}`, nome: `Extra ${dados.leads.length}` });
    gravarDemo(dados);
  }

  it('[C55] com 199 leads criar o 200º é aceito; com 200 criar é recusado com a mensagem da demonstração', async () => {
    comLeads(199);
    expect((await criar('Duzentos')).status).toBe(201);
    expect(lerDemo().leads.length).toBe(200);

    const erro = await criar('Duzentos e um').catch((e) => e);
    expect(erro.response.status).toBe(422);
    expect(mensagemDeErro(erro, 'Falha ao criar lead')).toBe(
      'A demonstração aceita até 200 leads. Use Recomeçar demonstração para limpar.',
    );
    expect(lerDemo().leads.length).toBe(200);
  });
});

describe('o que a demo guarda', () => {
  it('[C57] depois de criar, editar, mover e apagar leads, a única chave do localStorage é unum_crm_demo:v1 e não há cookie', async () => {
    const criado = (await criar('Rastro')).data as { id: string };
    await api.patch(`/leads/${criado.id}`, { nome: 'Rastro Editado' });
    await api.put(`/leads/${criado.id}`, { status: 'ATENDIMENTO' });
    await api.delete(`/leads/${criado.id}`);
    expect(Object.keys(window.localStorage)).toEqual([CHAVE_DA_DEMO]);
    expect(document.cookie).toBe('');
  });

  it('[C58] o JSON tem exatamente as 8 chaves e cada lead tem as chaves de um lead do GET /leads', async () => {
    await criar('Formato');
    const guardado = JSON.parse(window.localStorage.getItem(CHAVE_DA_DEMO) as string);
    expect(Object.keys(guardado).sort()).toEqual(['atividades', 'empresa', 'funil', 'interacoes', 'leads', 'origens', 'ultimo_acesso', 'versao']);

    const opcionais = ['agendado_em', 'duracao_min', 'google_evento_link', 'google_situacao'];
    const obrigatorias = Object.keys(leadDaApi).filter((chave) => !opcionais.includes(chave));
    const aMais = ['cpf', 'data_nascimento', 'origem', 'sales'];
    for (const lead of guardado.leads as Array<Record<string, unknown>>) {
      const chaves = Object.keys(lead);
      for (const chave of obrigatorias) expect(chaves, chave).toContain(chave);
      for (const chave of chaves) expect([...Object.keys(leadDaApi), ...aMais], chave).toContain(chave);
    }
  });
});
