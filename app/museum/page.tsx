import { lastMuseum } from "@/lib/atlas/project-checkpoint";
import { allCollectionSources } from "@/lib/collection/sources";
import MuseumClient from "./MuseumClient";

export const dynamic = "force-dynamic";

export default function MuseumPage() {
  const sources = allCollectionSources()
    .filter((s) => s.parseable)
    .map((s) => s.id);
  return <MuseumClient initial={lastMuseum(sources)} />;
}
