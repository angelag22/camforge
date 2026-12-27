import type { CameraRecord } from "@/lib/types";
import type { Connector } from "./types";

const SCT_FEED_URL = ""; // TODO: pegar URL pública del feed de cámaras de SCT

export const sctConnector: Connector = {
  source: {
    id: "sct-traffic",
    name: "Servei Català de Trànsit",
    kind: "traffic",
    license_class: "redistributable",
    attribution: "© Servei Català de Trànsit",
    homepage: "https://transit.gencat.cat",
  },

  async discover(): Promise<CameraRecord[]> {
    if (!SCT_FEED_URL) {
      throw new Error("Falta configurar SCT_FEED_URL en src/connectors/sct.ts");
    }

    const res = await fetch(SCT_FEED_URL);
    if (!res.ok) {
      throw new Error(`SCT HTTP ${res.status}`);
    }

    // TODO: parsear la respuesta de SCT y devolver CameraRecord[]
    return [];
  },
};
