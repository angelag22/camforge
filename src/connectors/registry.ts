import type { Connector } from "./types";
import { caltransConnector } from "./caltrans";
import { tflConnector } from "./tfl";
import { windyConnector } from "./windy";
import { youtubeConnector } from "./youtube";
import { wsdotConnector } from "./wsdot";
import { five11Connector } from "./five11";
import { vegvesenConnector } from "./vegvesen";
import { sctConnector } from "./sct";

// Add new public-source connectors here. Keep the registry to genuinely
// public-by-design sources; the ingest gate rejects anything else.
export const connectors: Connector[] = [
  caltransConnector, // California DOT — no key, redistributable
  tflConnector, // London JamCams — optional key, redistributable
  windyConnector, // global directory — needs key, display-only
  youtubeConnector, // famous public livecams — needs key, embed-only
  wsdotConnector, // Washington DOT — needs free AccessCode
  five11Connector, // US 511 states — needs per-state keys (FIVE11 env)
  sctConnector, // Servei Catal� de Tr�nsit (Catalunya)
  vegvesenConnector, // Norway DOT — needs free Vegvesen DATEX credentials
];

export function getConnector(id: string): Connector | undefined {
  return connectors.find((c) => c.source.id === id);
}
