import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

import { Button } from "@/components/ui/button";
import { applyTheme, getInitialTheme, persistTheme, type Theme } from "@/lib/theme";

/**
 * Toggle claro/escuro no cabeçalho. O tema escolhido persiste em
 * localStorage; na primeira visita respeita a preferência do sistema.
 * O estado inicial é "dark" para não divergir do HTML do servidor — o
 * tema real é aplicado no primeiro efeito (e o script inline do <head>
 * já o aplicou antes da primeira pintura).
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("dark");

  useEffect(() => {
    setTheme(getInitialTheme());
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const toggle = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    persistTheme(next);
  };

  return (
    <Button
      variant="outline"
      size="icon"
      onClick={toggle}
      aria-label={theme === "dark" ? "Mudar para tema claro" : "Mudar para tema escuro"}
      title={theme === "dark" ? "Tema claro" : "Tema escuro"}
      className="min-h-11 min-w-11 shrink-0 active:scale-95"
    >
      {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </Button>
  );
}
