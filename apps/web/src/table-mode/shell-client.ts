import { createContext, useEffect, useState } from "react";
import { API_BASE, ROUTES } from "@dmsp/shared";

function isHealthResponse(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return record.ok === true && typeof record.version === "string" && typeof record.bookDataLoaded === "boolean";
}

type ShellState = "development" | "insecure" | "unsupported" | "checking" | "missing" | "ready" | "error";
export type Connection = "checking" | "offline" | "unreachable" | "online";
interface InstallPrompt extends Event { prompt(): Promise<unknown> }
let installPrompt: InstallPrompt | undefined;

if (import.meta.env.PROD) {
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    installPrompt = event as InstallPrompt;
  });
  window.addEventListener("appinstalled", () => { installPrompt = undefined; });
}

export async function installTableApp() {
  const prompt = installPrompt;
  installPrompt = undefined;
  await prompt?.prompt();
}

function capability(): ShellState {
  if (!window.isSecureContext) return "insecure";
  if (!import.meta.env.PROD) return "development";
  if (!("serviceWorker" in navigator) || !("caches" in window)) return "unsupported";
  return "checking";
}

function checkWorker(worker: ServiceWorker, command: string): Promise<ShellState> {
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const finish = (state: ShellState) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(state);
    };
    const timer = window.setTimeout(() => finish("error"), 20_000);
    channel.port1.onmessage = ({ data }) => finish(
      !data ? "error" : data.total > 0 && data.available === data.total ? "ready" : "missing",
    );
    try {
      worker.postMessage(command, [channel.port2]);
    } catch {
      finish("error");
    }
  });
}

function waitForController(container: ServiceWorkerContainer, registration: ServiceWorkerRegistration) {
  return new Promise<ServiceWorker>((resolve, reject) => {
    const installing = registration.installing;
    const finish = (worker?: ServiceWorker) => {
      clearTimeout(timer);
      container.removeEventListener("controllerchange", check);
      installing?.removeEventListener("statechange", check);
      if (worker) resolve(worker);
      else reject(new Error("Table worker did not take control"));
    };
    const check = () => {
      if (container.controller) finish(container.controller);
      else if (installing?.state === "redundant") finish();
    };
    const timer = window.setTimeout(() => finish(), 20_000);
    container.addEventListener("controllerchange", check);
    installing?.addEventListener("statechange", check);
    check();
  });
}

export function useTableShell() {
  const supported = capability();
  const [shell, setShell] = useState<ShellState>(supported);
  const [preparing, setPreparing] = useState(false);
  const [installed, setInstalled] = useState(() => matchMedia("(display-mode: standalone)").matches);
  const [canInstall, setCanInstall] = useState(Boolean(installPrompt));

  useEffect(() => {
    const display = matchMedia("(display-mode: standalone)");
    const updateInstall = () => {
      setInstalled(display.matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
      setCanInstall(Boolean(installPrompt));
    };
    const onInstalled = () => { setInstalled(true); setCanInstall(false); };
    window.addEventListener("beforeinstallprompt", updateInstall);
    window.addEventListener("appinstalled", onInstalled);
    display.addEventListener("change", updateInstall);
    updateInstall();
    return () => {
      window.removeEventListener("beforeinstallprompt", updateInstall);
      window.removeEventListener("appinstalled", onInstalled);
      display.removeEventListener("change", updateInstall);
    };
  }, []);

  useEffect(() => {
    if (supported !== "checking") return;
    let active = true;
    const container = navigator.serviceWorker;
    const inspect = async () => {
      const current = container.controller;
      const result = current ? await checkWorker(current, "inspect-shell") : "missing";
      if (active && current === container.controller) setShell(result);
    };
    void inspect();
    container.addEventListener("controllerchange", inspect);
    window.addEventListener("focus", inspect);
    return () => {
      active = false;
      container.removeEventListener("controllerchange", inspect);
      window.removeEventListener("focus", inspect);
    };
  }, [supported]);

  async function prepareShell() {
    setPreparing(true);
    try {
      const container = navigator.serviceWorker;
      if (shell === "ready" && container.controller) {
        setShell(await checkWorker(container.controller, "inspect-shell"));
        return;
      }
      const registration = await container.register("/table-worker.js", { updateViaCache: "none" });
      const worker = await waitForController(container, registration);
      setShell(await checkWorker(worker, "prepare-shell"));
    } catch {
      setShell("error");
    } finally {
      setPreparing(false);
    }
  }

  return { shell, preparing, installed, canInstall, prepareShell, clearInstall: () => setCanInstall(false) };
}

/** Probed once by the Table layout and shared with its pages. */
export const TableConnection = createContext<Connection>("checking");

export function useServerConnection() {
  const [connection, setConnection] = useState<Connection>("checking");
  useEffect(() => {
    let request: AbortController | undefined;
    async function probe() {
      request?.abort();
      if (!navigator.onLine) { setConnection("offline"); return; }
      const current = new AbortController();
      request = current;
      try {
        const response = await fetch(API_BASE + ROUTES.health, {
          cache: "no-store",
          signal: AbortSignal.any([current.signal, AbortSignal.timeout(4_000)]),
        });
        if (!response.ok || !isHealthResponse(await response.json())) throw new Error();
        if (!current.signal.aborted) setConnection("online");
      } catch {
        if (!current.signal.aborted) setConnection(navigator.onLine ? "unreachable" : "offline");
      }
    }
    const timer = window.setInterval(probe, 15_000);
    for (const event of ["online", "offline", "focus"]) window.addEventListener(event, probe);
    void probe();
    return () => {
      clearInterval(timer);
      request?.abort();
      for (const event of ["online", "offline", "focus"]) window.removeEventListener(event, probe);
    };
  }, []);
  return connection;
}
