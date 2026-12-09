import { render, screen, waitFor } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import AuthGuard from "./AuthGuard";
import { useAuthStore } from "@/store/authStore";
import { usePathname } from "next/navigation";
import { redirectToHostedUI } from "@/lib/pkce";

// spec crm-demonstracao, S1 / Changes underneath (domain): /demo e o que vem abaixo são públicos.

vi.mock("next/navigation", () => ({
  usePathname: vi.fn(),
}));

vi.mock("@/store/authStore", () => ({
  useAuthStore: Object.assign(vi.fn(), {
    persist: {
      onFinishHydration: vi.fn(),
      hasHydrated: vi.fn(),
    },
  }),
}));

vi.mock("./PendingTermsGate", () => ({
  default: () => <div data-testid="pending-terms-gate" />,
}));

vi.mock("@/lib/pkce", () => ({
  redirectToHostedUI: vi.fn(async () => {}),
}));

describe("AuthGuard sob /demo", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (useAuthStore.persist.hasHydrated as any).mockReturnValue(true);
    (useAuthStore.persist.onFinishHydration as any).mockReturnValue(() => {});
    (useAuthStore as any).mockReturnValue({
      isAuthenticated: false,
      session: null,
      logout: vi.fn(),
    });
  });

  it("[C2] trata como público /demo, /demo/ e /demo/configuracoes, e não trata /demonstracao, /demo-x nem /kanban", async () => {
    const publicos = ["/demo", "/demo/", "/demo/configuracoes"];
    const privados = ["/demonstracao", "/demo-x", "/kanban"];

    for (const caminho of publicos) {
      (usePathname as any).mockReturnValue(caminho);
      const { unmount } = render(
        <AuthGuard>
          <div data-testid="conteudo">Conteúdo</div>
        </AuthGuard>,
      );
      await waitFor(() => expect(screen.getByTestId("conteudo")).toBeInTheDocument());
      expect(redirectToHostedUI, caminho).not.toHaveBeenCalled();
      unmount();
    }

    for (const caminho of privados) {
      (usePathname as any).mockReturnValue(caminho);
      const { unmount } = render(
        <AuthGuard>
          <div data-testid="conteudo">Conteúdo</div>
        </AuthGuard>,
      );
      await waitFor(() => expect(redirectToHostedUI, caminho).toHaveBeenCalledWith(caminho));
      expect(screen.queryByTestId("conteudo"), caminho).not.toBeInTheDocument();
      unmount();
      vi.mocked(redirectToHostedUI).mockClear();
    }
  });
});
