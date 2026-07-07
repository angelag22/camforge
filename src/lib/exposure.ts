// Defensive exposure scoring + CVE matching for the OSINT module (P5). Operates
// on exposure METADATA only (product/port/transport) — never on device access.
// Used to prioritize which authorized-asset exposures to route to responsible
// disclosure first.

export interface ExposureInput {
  port?: number | null;
  transport?: string | null;
  product?: string | null;
}

// Well-known, widely-documented camera CVEs by vendor. Kept small and static;
// a production build would join product+firmware against a live CVE feed.
const VENDOR_CVES: Record<string, string[]> = {
  hikvision: ["CVE-2021-36260"], // unauthenticated command injection
  dahua: ["CVE-2021-33044", "CVE-2021-33045"], // authentication bypass
  uniview: ["CVE-2021-45039"],
  axis: [],
};

export function matchCVEs(product?: string | null): string[] {
  if (!product) return [];
  const p = product.toLowerCase();
  for (const [vendor, cves] of Object.entries(VENDOR_CVES)) {
    if (p.includes(vendor)) return cves;
  }
  return [];
}

// 0–10 exposure score. Higher = disclose sooner.
export function scoreExposure(input: ExposureInput): number {
  let s = 1;
  const port = input.port ?? 0;
  const transport = (input.transport ?? "").toLowerCase();
  const product = (input.product ?? "").toLowerCase();

  if (port === 554 || transport === "rtsp") s += 3; // exposed stream port
  if (port === 80 || port === 8080 || port === 8000) s += 1; // exposed web UI
  if (/hikvision|dahua|uniview|axis|foscam|reolink/.test(product)) s += 2; // known default-cred vendors
  s += Math.min(matchCVEs(product).length * 2, 4); // known CVEs

  return Math.max(0, Math.min(10, s));
}
