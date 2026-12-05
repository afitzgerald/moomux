import qrcode from "qrcode-generator";
import { parsePairingLink } from "./pairing.js";

export function installMacPairing({ local, host, call, choose, macDesktop }) {
  const $ = id => document.getElementById(id);
  const sheet = $("settings-sheet");
  const button = $("pair-phone");
  const result = $("mac-pair-result");
  const status = $("pair-progress");
  const qr = $("mac-pair-qr");
  let generation = 0, pending = false, lastState;
  function clear() {
    result.hidden = true;
    qr.removeAttribute("src");
    $("mac-pair-link").textContent = "";
    $("mac-pair-owner").textContent = "";
    status.hidden = true;
    status.textContent = "";
  }
  // Pairing asks the local core for a link, which Ubuntu has too.
  button.hidden = !macDesktop && !local;
  $("pair-help").hidden = !macDesktop && !local;
  $("pair-help").textContent = local
    ? "Pairing can turn on this core’s Tailscale listener for devices signed in with your account."
    : "To pair a phone, select the local Unix socket on the Mac running the core.";
  const endpoint = host && URL.parse(`moomux://${host}`);
  $("core-host-name").textContent = local ? macDesktop ? "this Mac" : "this computer" : endpoint?.hostname || host;
  $("core-port-number").textContent = endpoint?.port || "45876";
  $("change-core").onclick = () => {
    sheet.querySelector("form").requestSubmit();
    choose();
  };
  button.onclick = async () => {
    if (!local || pending || !sheet.open) return;
    const request = generation;
    clear();
    pending = button.disabled = true;
    status.hidden = false;
    status.textContent = "Requesting a pairing link…";
    try {
      const { pairing } = (await call("Pair")) || {};
      if (generation !== request) return;
      if (!pairing || typeof pairing.owner !== "string" || !pairing.owner.trim() ||
          typeof pairing.name !== "string") throw Error("The core returned an incomplete pairing result.");
      parsePairingLink(pairing.link);
      const code = qrcode(0, "M");
      const bytes = new TextEncoder().encode(pairing.link);
      if (bytes.length > 2331) throw Error("The pairing link is too long for a QR code.");
      code.addData(String.fromCharCode(...bytes), "Byte");
      code.make();
      qr.src = code.createDataURL(4);
      $("mac-pair-link").textContent = pairing.link;
      $("mac-pair-owner").textContent = `Scan with Moomux on your phone. Sign in to Tailscale as ${pairing.owner}.` +
        (pairing.turned_on === true ? " The core’s tailnet listener is now on." : "");
      status.hidden = true;
      result.hidden = false;
    } catch (error) {
      if (generation !== request) return;
      const reason = error?.message || String(error);
      status.textContent = /^unknown method/i.test(reason)
        ? "This moomux core is too old to pair — upgrade it." : `Could not pair: ${reason}`;
    } finally {
      pending = false;
      button.disabled = !local;
      if (generation !== request) clear();
    }
  };
  return online => {
    const state = sheet.open ? online ? "connected" : "not connected" : "closed";
    if (lastState === state) return;
    lastState = state;
    generation++;
    clear();
    button.disabled = !local || pending;
    $("core-endpoint").textContent = `${local ? "Local Unix socket" : `TCP: ${host}`} · ${state}`;
  };
}
