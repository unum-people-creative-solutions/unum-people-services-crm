"use client";

import { useEffect } from "react";
import { iniciarJornada } from "./jornada";

// Liga a jornada enquanto a demo está na tela. Fica no DemoProvider, fora do que o "Recomeçar"
// remonta, para a flag ser lida e `crm_demo_aberta` sair uma vez por carga.
export function JornadaDaDemo() {
  useEffect(() => iniciarJornada(), []);
  return null;
}
