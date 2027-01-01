// Remplace Tauri dans les tests d'interface : fichiers en mémoire.
(() => {
  const files = (window.__files = new Map());
  const calls = (window.__calls = []);
  let drafts = 0;
  let callbacks = 0;
  // Fichier glissé sur la fenêtre.
  const heard = {};
  window.__drag = (type, x, y, paths) => heard[`tauri://drag-${type}`]?.({ event: "", id: 0, payload: { paths, position: { x, y } } });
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
    transformCallback: (run) => {
      const id = ++callbacks;
      window[`__callback${id}`] = run;
      return id;
    },
    async invoke(command, args, options) {
      calls.push(command);
      switch (command) {
        case "plugin:event|listen":
          heard[args.event] = window[`__callback${args.handler}`];
          return args.handler;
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
        case "ouvrir_adresse":
          window.__url = args.adresse;
          return;
        case "ouvrir_lien":
          window.__link = args.adresse;
          return;
        case "enregistrer": {
          if (window.__fail) throw "Disque plein";
          files.set(decodeURIComponent(options.headers.chemin), new Uint8Array(args));
          window.__backups = options.headers.sauvegardes;
          return window.__backupFails ? "Clé USB absente" : null;
        }
        case "ouvrir": {
          const bytes = files.get(args.chemin);
          if (!bytes) throw "Fichier introuvable";
          const excel = args.chemin.endsWith(".xlsx");
          window.__csv = args.csv;
          return answer({ importe: excel || !!args.csv, pertes: excel ? ["1 graphique"] : [] }, bytes);
        }
        case "apercu_csv": {
          const { separateur = ";", decimale = separateur === "," ? "." : ",", texte } = args.choix;
          const lignes = [[["Nom", false], ["Prix", false]], [["<b>Vis</b>", false], ["1,5", !texte]]];
          return { separateur, decimale, lignes, total_lignes: 1200, total_colonnes: 2 };
        }
        case "exporter_csv":
          window.__csv = options.headers;
          return;
        case "exporter_pdf":
          window.__pdf = JSON.parse(new TextDecoder().decode(args));
          return;
        case "imprimer":
          window.__pdf = JSON.parse(new TextDecoder().decode(args));
          return !!window.__mac;
        case "imprimer_fenetre":
          window.__printed = true;
          return;
        case "joindre":
          return args.chemins.map((c, i) => ({ id: `pj-${String(i + c.length).repeat(64).slice(0, 64)}`, nom: c.split("/").pop() }));
        case "originaux_changes":
          return args.ids.filter((id) => window.__changed?.has(id)).map((id) => ({ id, chemin: "/moi/Documents/devis.pdf", quand: Date.UTC(2027, 0, 1, 9, 5) }));
        case "recopier_original":
          window.__changed.delete(args.id);
          return { id: `pj-${"f".repeat(64)}`, nom: "devis.pdf" };
        case "chemin_piece":
          return `/cache/${args.nom}`;
        case "ouvrir_piece":
          window.__piece = args;
          return;
        case "dossier_sauvegardes":
          return args.dossier || "/moi/Documents/Calc machine/Sauvegardes";
        case "lister_sauvegardes":
          return window.__copies ?? [];
        case "nommer_version": {
          const path = `/copies/${args.nom}.calc`;
          files.set(path, files.get(args.copie ?? args.chemin));
          (window.__copies ??= []).unshift({ jour: "2026-12-17", heure: "18:05", nom: args.nom, chemin: path, taille: 2048 });
          return;
        }
        case "oublier_version":
          window.__copies = window.__copies.filter((c) => c.chemin !== args.copie);
          return;
        case "nouveau_brouillon":
          return `/brouillons/${++drafts}.calc`;
        case "retirer_brouillon":
          files.delete(args.chemin);
          return;
        case "renommer": {
          const path = args.chemin.replace(/[^/]+$/, `${args.nom.trim()}.calc`);
          if (files.has(path)) throw `Un fichier « ${args.nom}.calc » existe déjà dans ce dossier.`;
          files.set(path, files.get(args.chemin));
          files.delete(args.chemin);
          return path;
        }
        case "montrer_fichier":
          window.__revealed = args.chemin;
          return;
        case "plugin:window|is_fullscreen":
          return !!window.__fullscreen;
        case "plugin:window|set_fullscreen":
          window.__fullscreen = args.value;
          return;
        case "barre_de_titre":
          return window.__titleBar ?? 0;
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
