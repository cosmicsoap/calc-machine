// Remplace Tauri dans les tests d'interface : fichiers en mémoire.
(() => {
  const files = (window.__files = new Map());
  const calls = (window.__calls = []);
  let drafts = 0;
  window.__dialog = null; // réponse de la prochaine boîte ouvrir / enregistrer
  window.__fail = false;
  const answer = (head, bytes) => {
    const h = new TextEncoder().encode(JSON.stringify(head));
    const out = new Uint8Array(4 + h.length + bytes.length);
    new DataView(out.buffer).setUint32(0, h.length, true);
    out.set(h, 4);
    out.set(bytes, 4 + h.length);
    return out.buffer;
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: () => 0,
    async invoke(command, args, options) {
      calls.push(command);
      switch (command) {
        case "plugin:app|version":
          return window.__version ?? null;
        case "plugin:updater|check":
          return window.__update ?? null;
        case "plugin:updater|download":
          return 7;
        case "plugin:updater|install":
          if (window.__updateFails) throw "signature invalide";
          return;
        case "systeme":
          return "linux (x86_64)";
        case "ouvrir_lien":
          window.__link = args.adresse;
          return;
        case "enregistrer": {
          if (window.__fail) throw "Disque plein";
          files.set(decodeURIComponent(options.headers.chemin), new Uint8Array(args));
          return;
        }
        case "ouvrir": {
          const bytes = files.get(args.chemin);
          if (!bytes) throw "Fichier introuvable";
          const importe = args.chemin.endsWith(".xlsx");
          return answer({ importe, pertes: importe ? ["1 graphique"] : [] }, bytes);
        }
        case "nouveau_brouillon":
          return `/brouillons/${++drafts}.calc`;
        case "retirer_brouillon":
          files.delete(args.chemin);
          return;
        case "fichier_present":
          return files.has(args.chemin);
        case "plugin:dialog|open":
        case "plugin:dialog|save":
          return window.__dialog;
      }
      return null;
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
})();
