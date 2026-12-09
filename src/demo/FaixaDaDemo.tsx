"use client";

import { useEffect, useState } from "react";
import { armazenamentoIndisponivel, observarArmazenamento } from "./armazenamento";
import { useRecomecarDemo } from "./DemoContext";

const MENSAGEM_SEM_ARMAZENAMENTO = "Seus testes não ficam salvos neste navegador.";

// Faixa no alto da demo: o aviso de dados só na aba e o "Recomeçar demonstração".
export function FaixaDaDemo() {
  const recomecar = useRecomecarDemo();
  const [semArmazenamento, setSemArmazenamento] = useState(false);

  useEffect(() => {
    setSemArmazenamento(armazenamentoIndisponivel());
    return observarArmazenamento(() => setSemArmazenamento(armazenamentoIndisponivel()));
  }, []);

  const aoRecomecar = () => {
    if (window.confirm("Recomeçar a demonstração? Os dados que você cadastrou serão trocados pelos de exemplo.")) recomecar();
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 px-4 py-2 text-sm text-slate-700">
      <span role="status">{semArmazenamento ? MENSAGEM_SEM_ARMAZENAMENTO : ""}</span>
      <button type="button" onClick={aoRecomecar} className="rounded-md border border-slate-300 bg-white px-3 py-1 font-medium hover:bg-slate-50">
        Recomeçar demonstração
      </button>
    </div>
  );
}
