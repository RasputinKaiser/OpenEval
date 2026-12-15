import { historyDestinations } from "./history-destinations";
import { ArrowUpRight } from "lucide-react";

type Destination = (typeof historyDestinations)[number][0];
const menus: Record<string, Destination[]> = {
  "Session telemetry": ["/passages", "/diagnostics"],
  Diagnostics: ["/passages", "/investigate"],
  "Reading library": ["/passages", "/investigate"],
};
export function HistoryTools({ title }: { title: string }) {
  const links = menus[title];
  if (!links) return null;
  return (
    <nav
      aria-label="Related history tools"
      className="history-tools history-links"
    >
      {links.map((href) => {
        const [, label, hint] = historyDestinations.find((d) => d[0] === href)!;
        return (
          <a key={href} href={href} title={hint}>
            {label} <ArrowUpRight size={13} />
          </a>
        );
      })}
    </nav>
  );
}
