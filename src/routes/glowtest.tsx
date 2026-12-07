import { createFileRoute } from "@tanstack/react-router";
import { useCoverGlow } from "@/hooks/useCoverGlow";
export const Route = createFileRoute("/glowtest")({ component: C });
function C() {
  const g = useCoverGlow("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  return <div className="fixed inset-0 z-[9999] bg-black"><div data-testid="g" className="absolute inset-0" style={{background:`radial-gradient(120% 55% at 50% 22%, rgba(${g.primary},0.75) 0%, rgba(${g.primary},0.28) 45%, transparent 75%)`}}>{g.primary}</div></div>;
}
