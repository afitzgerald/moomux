// Store one spelling for each endpoint. IPv6 needs brackets only with a port.
export function normalizeHost(input) {
  if (typeof input !== "string") return null;
  const value = input.trim();
  if (!value || /[\s/?#@\\%]/.test(value)) return null;
  const match = value.match(/^\[([^\]]+)\](?::(\d+))?$/);
  let address, port;
  if (match || value.split(":").length > 2) {
    try {
      address = new URL(`http://[${match ? match[1] : value}]/`).hostname;
    } catch { return null; }
    port = match?.[2];
  } else {
    const parts = value.match(/^([a-zA-Z0-9_.-]+)(?::(\d+))?$/);
    if (!parts) return null;
    address = parts[1].toLowerCase().replace(/\.$/, "");
    if (!address) return null;
    port = parts[2];
  }
  if (port === undefined || Number(port) === 45876) return address.replace(/^\[|\]$/g, "");
  return Number(port) >= 1 && Number(port) <= 65535 ? `${address}:${Number(port)}` : null;
}
