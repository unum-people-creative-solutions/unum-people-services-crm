import { useRef, type MouseEvent } from "react";
import { CalendarDays, Megaphone } from "lucide-react";
import { emitirEEnviar } from "./jornada";

// Textos e link da demonstração que levam aos planos (spec crm-demonstracao, S5).
export const URL_DOS_PLANOS = "https://unumpeople.app/crm#plano";
export const AVISO_DA_DEMO = "Você está numa demonstração. O que você cadastrar fica só neste navegador e é apagado 7 dias depois do seu último acesso.";
export const TEXTO_GOOGLE_AGENDA_DA_DEMO =
  "Na versão completa, o CRM leva seus agendamentos para o seu Google Agenda e avisa quando o horário já está ocupado.";
export const TEXTO_GOOGLE_ADS_DA_DEMO =
  "Na versão completa, o CRM avisa o Google Ads de cada venda, para seus anúncios encontrarem mais clientes como os seus.";

// O clique que o navegador abre em outra aba, ou que não é o botão principal: a demo fica na tela e
// o evento sai quando a flag responder, sem segurar nada.
function abreForaDestaAba(evento: MouseEvent<HTMLAnchorElement>): boolean {
  return evento.button !== 0 || evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.altKey;
}

// Abre na mesma aba: sem target="_blank". Com a flag da jornada ainda sem resposta, o link segura a
// saída até o lote com `crm_demo_planos` sair (ou o tempo máximo passar) e então clica de novo.
export function ConhecerOsPlanos({ className = "" }: { className?: string }) {
  const segurando = useRef(false);
  const liberado = useRef(false);
  const aoClicar = (evento: MouseEvent<HTMLAnchorElement>) => {
    if (liberado.current) {
      // o clique de volta, depois da espera: o evento já foi medido
      liberado.current = false;
      return;
    }
    if (segurando.current) {
      evento.preventDefault();
      return;
    }
    const espera = emitirEEnviar("crm_demo_planos");
    if (!espera || abreForaDestaAba(evento)) return;
    evento.preventDefault();
    segurando.current = true;
    const link = evento.currentTarget;
    void espera.then(() => {
      segurando.current = false;
      liberado.current = true;
      link.click();
    });
  };
  return (
    <a
      href={URL_DOS_PLANOS}
      onClick={aoClicar}
      className={`inline-flex items-center rounded-md bg-brand-blue px-3 py-1 text-sm font-bold text-white hover:opacity-90 ${className}`}
    >
      Conhecer os planos
    </a>
  );
}

// O lugar de uma aba de integração que a demo não liga.
export function IntegracaoDesligada({ integracao }: { integracao: "google-ads" | "google-agenda" }) {
  const agenda = integracao === "google-agenda";
  const Icone = agenda ? CalendarDays : Megaphone;
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6">
      <Icone className="mb-3 text-brand-blue" size={24} />
      <p className="mb-4 text-sm font-medium text-gray-700">{agenda ? TEXTO_GOOGLE_AGENDA_DA_DEMO : TEXTO_GOOGLE_ADS_DA_DEMO}</p>
      <ConhecerOsPlanos />
    </div>
  );
}
