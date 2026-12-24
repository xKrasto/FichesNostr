import italian from "./it.json";

const preference = localStorage.getItem("language") ?? navigator.language;
let language = /^it(-|$)/i.test(preference) ? "it" : "en";
const catalog: Record<string, string> = italian;

export function tr(text: string) {
  const key = text.trim();
  return language === "it" && Object.hasOwn(catalog, key) ? text.replace(key, catalog[key]) : text;
}

const bindings = new Map<Node, () => void>();

// Replace a previous binding when a status or button changes its message.
export function bindText(element: HTMLElement, message: string, format = tr) {
  const update = () => { element.textContent = format(message); };
  bindings.set(element, update);
  update();
}

export function localizePage(refresh: () => void) {
  const selector = document.querySelector<HTMLSelectElement>("#language")!;
  selector.value = language;
  document.documentElement.lang = language;

  // Capture the original markup once. Dynamically rendered player names and
  // form values must never be treated as translation keys.
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const source = node.nodeValue!;
    if (Object.hasOwn(catalog, source.trim())) {
      bindings.set(node, () => { node.nodeValue = tr(source); });
    }
  }
  for (const element of document.querySelectorAll("[aria-label], [placeholder]")) {
    for (const attribute of ["aria-label", "placeholder"]) {
      const node = element.getAttributeNode(attribute);
      if (!node) continue;
      const source = node.value;
      bindings.set(node, () => { node.value = tr(source); });
    }
  }
  function translate() {
    for (const [node, update] of bindings) {
      if (node instanceof Attr || node.isConnected) update();
      else bindings.delete(node);
    }
  }
  translate();
  selector.onchange = () => {
    language = selector.value === "it" ? "it" : "en";
    localStorage.setItem("language", language);
    document.documentElement.lang = language;
    translate();
    refresh();
  };
}

export function potName(name: string) {
  return name.replace(/^(Main pot|Side pot)/, tr);
}

// History is shared as English strings across clients. Only translate action
// phrases in their ledger positions, leaving seat labels and amounts intact.
export function historyText(entry: string): string {
  if (language === "en") return entry;
  if (entry.startsWith("Undid: ")) return "Annullata: " + historyText(entry.slice(7));
  return tr(entry)
    .replace(/^(Main pot|Side pot \d+)(?= ? )/, potName)
    .replace(/^Seats reordered: /, "Posti riordinati: ")
    .replace(/^Pot reset · Returned (\d+) to contributors$/, "Piatto azzerato · $1 restituite ai partecipanti")
    .replace(/ · No blinds$/, " · Senza bui")
    .replace(/(#\d+) posted /g, "$1 ha messo ")
    .replace(/ · Returned (\d+) uncalled to #/, " · $1 non viste restituite a #")
    .replace(/ \(by host\)$/, " (dall’organizzatore)")
    .replace(/(#\d+) · adjustment /, "$1 · modifica ")
    .replace(/(#\d+) sent (\d+) to /, "$1 ha inviato $2 a ")
    .replace(/(#\d+) (joined with|added|passed|won|split|is AFK|is back|folded|checked|called|raised to|bet)\b/,
      (_, seat, action: string) => seat + " " + ({
        "joined with": "è entrato con", added: "ha aggiunto", passed: "ha passato il turno",
        won: "ha vinto", split: "si dividono", "is AFK": "è assente", "is back": "è tornato",
        folded: "ha lasciato", checked: "ha fatto check", called: "ha visto",
        "raised to": "ha rilanciato a", bet: "ha puntato",
      } as Record<string, string>)[action])
    .replace(/(\d+) each/, "$1 a testa")
    .replace(/(\d+) left in pot/, "$1 rimaste nel piatto");
}
