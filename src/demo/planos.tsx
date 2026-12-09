import { CalendarDays, Megaphone } from "lucide-react";
import { emitirEEnviar } from "./jornada";

// Textos e link da demonstração que levam aos planos (spec crm-demonstracao, S5).
export const URL_DOS_PLANOS = "https://unumpeople.app/crm#plano";
export const AVISO_DA_DEMO = "Você está numa demonstração. O que você cadastrar fica só neste navegador.";
export const TEXTO_GOOGLE_AGENDA_DA_DEMO =
  "Na versão completa, o CRM leva seus agendamentos para o seu Google Agenda e avisa quando o horário já está ocupado.";
export const TEXTO_GOOGLE_ADS_DA_DEMO =
  "Na versão completa, o CRM avisa o Google Ads de cada venda, para seus anúncios encontrarem mais clientes como os seus.";

// Abre na mesma aba: sem target="_blank".
export function ConhecerOsPlanos({ className = "" }: { className?: string }) {
  return (
    <a
      href={URL_DOS_PLANOS}
      onClick={() => emitirEEnviar("crm_demo_planos")}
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
