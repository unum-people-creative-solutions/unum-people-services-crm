"use client";

import { useEffect, useRef, useState } from "react";
import { useAuthStore } from "@/store/authStore";
import { CalendarDays, Megaphone, Shield, User, Users } from "lucide-react";
import Navbar from "@/components/Navbar";
import TabMyAccount from "./_components/TabMyAccount";
import TabTeam from "./_components/TabTeam";
import TabGoogleAds from "./_components/TabGoogleAds";
import TabGoogleAgenda from "./_components/TabGoogleAgenda";
import { useAcessosDoCRM } from "@/contexts/AcessosContext";
import { useFlag } from "@/hooks/useFlag";
import { useEmDemo } from "@/demo/DemoContext";
import { IntegracaoDesligada } from "@/demo/planos";
import { emitirIntegracaoAberta } from "@/demo/jornada";

export default function SettingsPage() {
  const { session } = useAuthStore();
  // Na demo só há as duas integrações, desligadas: Minha Conta e Equipe não existem sem login.
  const emDemo = useEmDemo();
  const [activeTab, setActiveTab] = useState(emDemo ? "google-ads" : "my-account");
  // A aba de integração que o visitante já viu abrir nesta página: a aba conta quando passa a estar
  // aberta (a que chega aberta e a troca de aba), e não a cada clique nela. O ref também segura a
  // montagem repetida do StrictMode.
  const integracaoVista = useRef<string | null>(null);
  useEffect(() => {
    if (!emDemo || (activeTab !== "google-ads" && activeTab !== "google-agenda") || integracaoVista.current === activeTab) return;
    integracaoVista.current = activeTab;
    emitirIntegracaoAberta();
  }, [emDemo, activeTab]);
  const { pode, podeNoPortal, erro: erroAcessos } = useAcessosDoCRM();
  // gestao-de-acesso-f5 RF-07: a aba Equipe (link para o Portal) aparece para quem gere usuários no Portal, nunca por grupo ou role antigo.
  const podeVerEquipe = !emDemo && (session?.role === "GlobalAdmin" || podeNoPortal("portal.usuarios.gerir"));
  // A conexão do Google Ads fica nesta aba, para quem gere integrações ou é GlobalAdmin.
  const podeVerGoogleAds = emDemo || session?.role === "GlobalAdmin" || pode("crm.integracoes.gerir");
  // crm-google-agenda RF-19/RF-28: mesma regra do Google Ads, com crm-google-agenda e crm-agendamento ligadas.
  const googleAgendaLigada = useFlag("crm-google-agenda");
  const agendamentoLigado = useFlag("crm-agendamento");
  const podeVerGoogleAgenda = podeVerGoogleAds && (emDemo || (googleAgendaLigada && agendamentoLigado));

  // RF-21: o retorno do consentimento abre /settings?aba=google-agenda.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("aba") === "google-agenda") setActiveTab("google-agenda");
  }, []);

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col text-gray-900">
      <Navbar />

      <main className="p-4 md:p-8 max-w-4xl mx-auto w-full">
        <header className="mb-8">
          <h1 className="text-2xl font-black uppercase tracking-tight flex items-center gap-3">
            <Shield className="text-brand-blue" size={28} /> Configurações
          </h1>
          <p className="text-gray-500 text-sm font-medium">Gerencie suas informações, equipe e sistema.</p>
        </header>

        {erroAcessos && session?.role !== "GlobalAdmin" && (
          <p role="alert" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
            Não foi possível carregar suas permissões nesta empresa. A aba Equipe pode não aparecer. Recarregue a página para tentar de novo.
          </p>
        )}
        {/* Tab Navigation */}
        <div 
          role="tablist" 
          aria-label="Configurações"
          className="flex space-x-2 border-b border-gray-200 mb-6 overflow-x-auto"
        >
          {!emDemo && <button
            role="tab"
            aria-selected={activeTab === "my-account"}
            onClick={() => setActiveTab("my-account")}
            className={`flex items-center gap-2 px-4 py-3 font-bold text-sm border-b-2 transition-colors whitespace-nowrap ${
              activeTab === "my-account" 
                ? "border-brand-blue text-brand-blue" 
                : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
            }`}
          >
            <User size={18} /> Minha Conta
          </button>}

          {podeVerEquipe && (
            <button
              role="tab"
              aria-selected={activeTab === "team"}
              onClick={() => setActiveTab("team")}
              className={`flex items-center gap-2 px-4 py-3 font-bold text-sm border-b-2 transition-colors whitespace-nowrap ${
                activeTab === "team" 
                  ? "border-brand-blue text-brand-blue" 
                  : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
              }`}
            >
              <Users size={18} /> Equipe
            </button>
          )}

          {podeVerGoogleAds && (
            <button
              role="tab"
              aria-selected={activeTab === "google-ads"}
              onClick={() => setActiveTab("google-ads")}
              className={`flex items-center gap-2 px-4 py-3 font-bold text-sm border-b-2 transition-colors whitespace-nowrap ${
                activeTab === "google-ads"
                  ? "border-brand-blue text-brand-blue"
                  : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
              }`}
            >
              <Megaphone size={18} /> Google Ads
            </button>
          )}

          {podeVerGoogleAgenda && (
            <button
              role="tab"
              aria-selected={activeTab === "google-agenda"}
              onClick={() => setActiveTab("google-agenda")}
              className={`flex items-center gap-2 px-4 py-3 font-bold text-sm border-b-2 transition-colors whitespace-nowrap ${
                activeTab === "google-agenda"
                  ? "border-brand-blue text-brand-blue"
                  : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
              }`}
            >
              <CalendarDays size={18} /> Google Agenda
            </button>
          )}
        </div>

        {/* Tab Content */}
        <div role="tabpanel">
          {activeTab === "my-account" && !emDemo && <TabMyAccount />}
          {activeTab === "team" && podeVerEquipe && <TabTeam />}
          {activeTab === "google-ads" && podeVerGoogleAds && (emDemo ? <IntegracaoDesligada integracao="google-ads" /> : <TabGoogleAds />)}
          {activeTab === "google-agenda" && podeVerGoogleAgenda && (emDemo ? <IntegracaoDesligada integracao="google-agenda" /> : <TabGoogleAgenda />)}
        </div>
      </main>
    </div>
  );
}
