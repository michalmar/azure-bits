const byId = (id) => document.getElementById(id);
const sample = byId("sample");
const live = byId("live");
const status = byId("status");
const graphMap = byId("graph-map");
const compactGraphWidth = 600;
let csrf;
let graphEdges = [];
let matchedEdges = new Set();
let compactGraph;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderSources(list, sources, prefix) {
  list.replaceChildren(...sources.map(({ title, text }, index) => {
    const item = element("li");
    item.id = `${prefix}-${index}`;
    item.append(element("strong", title), element("p", text));
    return item;
  }));
}

function svgElement(tag, attributes = {}, text = "") {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.textContent = text;
  return node;
}

function renderGraphMap(compact) {
  const branches = new Map();
  const nodes = new Map();
  const links = [];
  for (const edge of graphEdges) {
    const [predicate, name, component] = edge;
    const role = predicate === "supplies" ? "Supplier" : "Product";
    const from = `${role}:${name}`;
    const to = `Component:${component}`;
    if (!branches.has(to)) branches.set(to, { Supplier: new Set(), Product: new Set() });
    branches.get(to)[role].add(from);
    nodes.set(from, { role, name });
    nodes.set(to, { role: "Component", name: component });
    links.push({ from, to, predicate, matched: matchedEdges.has(JSON.stringify(edge)) });
  }

  const width = compact ? 320 : 720;
  const positions = new Map();
  let top = compact ? 0 : 20;
  for (const [component, { Supplier, Product }] of branches) {
    const rows = Math.max(Supplier.size, Product.size, 1);
    const height = compact ? 280 : rows * 76 + 32;
    positions.set(component, { x: width / 2, y: top + (compact ? 129 : height / 2 - 9) });
    for (const [role, ids] of [["Supplier", Supplier], ["Product", Product]]) {
      Array.from(ids).forEach((id, i) => {
        if (positions.has(id)) return;
        const offset = i - (ids.size - 1) / 2;
        positions.set(id, compact
          ? { x: width / 2 + offset * 146, y: top + (role === "Supplier" ? 46 : 216) }
          : { x: role === "Supplier" ? 108 : 612, y: positions.get(component).y + offset * 76 });
      });
    }
    top += height;
  }

  const svg = svgElement("svg", {
    viewBox: `0 0 ${width} ${top}`, role: "img", "aria-labelledby": "graph-diagram-title",
  });
  svg.append(svgElement("title", { id: "graph-diagram-title" },
    "Supplier, component, and product graph. A text list of relationships follows."));
  const defs = svgElement("defs");
  for (const [id, className] of [["edge-arrow", "graph-arrow"], ["edge-arrow-match", "graph-arrow is-match"]]) {
    const marker = svgElement("marker", {
      id, viewBox: "0 0 8 8", refX: 7, refY: 4, markerWidth: 7, markerHeight: 7,
      markerUnits: "userSpaceOnUse", orient: "auto",
    });
    marker.append(svgElement("path", { d: "M0 0 L8 4 L0 8 Z", class: className }));
    defs.append(marker);
  }
  svg.append(defs);

  const matchedNodes = new Set();
  for (const { from, to, predicate, matched } of links) {
    const a = positions.get(from);
    const b = positions.get(to);
    const direction = compact ? Math.sign(b.y - a.y) : Math.sign(b.x - a.x);
    const dx = compact ? 0 : direction * 13;
    const dy = compact ? direction * 13 : 0;
    const x = (a.x + b.x) / 2;
    const y = (a.y + b.y) / 2;
    const endX = b.x - dx + (compact ? Math.sign(a.x - b.x) * 7 : 0);
    const endY = b.y - dy + (compact ? 0 : Math.sign(a.y - b.y) * 7);
    const curve = compact ? `${a.x} ${y}, ${endX} ${y}` : `${x} ${a.y}, ${x} ${endY}`;
    const group = svgElement("g", { class: matched ? "graph-link is-match" : "graph-link" });
    group.append(
      svgElement("path", {
        d: `M${a.x + dx} ${a.y + dy} C${curve}, ${endX} ${endY}`,
        "marker-end": `url(#edge-arrow${matched ? "-match" : ""})`,
      }),
      svgElement("text", {
        x: compact ? x + (a.x < b.x ? -29 : 29) : x,
        y: compact ? y + 4 : y - 10,
        "text-anchor": "middle",
      }, predicate),
    );
    svg.append(group);
    if (matched) {
      matchedNodes.add(from);
      matchedNodes.add(to);
    }
  }
  for (const [id, { role, name }] of nodes) {
    const { x, y } = positions.get(id);
    const group = svgElement("g", {
      class: `graph-node graph-node--${role.toLowerCase()}${matchedNodes.has(id) ? " is-match" : ""}`,
      transform: `translate(${x} ${y})`,
    });
    const sideLabel = compact && role !== "Product";
    const label = sideLabel ? { x: 19, "text-anchor": "start" } : { "text-anchor": "middle" };
    group.append(
      svgElement("circle", { r: 12 }),
      svgElement("text", { ...label, y: sideLabel ? 2 : 32 }, name),
      svgElement("text", {
        ...label, y: sideLabel ? 17 : 47, class: "graph-role",
      }, role),
    );
    svg.append(group);
  }
  graphMap.replaceChildren(svg);
  byId("graph-count").textContent = `Full graph from setup · ${nodes.size} nodes · ${links.length} edges`;
  byId("graph-match").hidden = !matchedNodes.size;
}

function updateGraphMap() {
  if (!graphEdges.length) return;
  compactGraph = graphMap.clientWidth < compactGraphWidth;
  renderGraphMap(compactGraph);
}

function setMatches(paths) {
  matchedEdges = new Set(paths.flatMap(({ supplier, component, product }) => [
    JSON.stringify(["supplies", supplier, component]),
    JSON.stringify(["requires", product, component]),
  ]));
  if (graphMap.clientWidth) updateGraphMap();
}

function renderRaw(id, upstream, isSample) {
  const details = byId(id);
  details.hidden = isSample;
  details.open = false;
  details.querySelector("p").textContent = upstream
    ? `HTTP ${upstream.status} · JSON body from Foundry IQ, formatted for readability.`
    : "No successful JSON response was received from Foundry IQ.";
  const code = details.querySelector("pre");
  code.hidden = !upstream;
  code.textContent = upstream ? JSON.stringify(upstream.body, null, 2) : "";
}

function render({ mode, graph, retrieval }) {
  const isSample = mode === "sample";
  status.textContent = isSample ? "Sample results · No Azure or model calls" : "Live results · Foundry IQ";
  byId("graph-summary").textContent = graph.error || (
    !graph.paths.length ? "No matching product paths were found." :
      `${new Set(graph.paths.map(({ product }) => product)).size} affected products. ${isSample ? "Local sample traversal." : "Paths returned by Foundry IQ."}`
  );
  byId("graph-summary").toggleAttribute("data-error", Boolean(graph.error));
  byId("paths").replaceChildren(...graph.paths.map(({ supplier, component, product, sourceIds }) => {
    const row = element("li");
    const citations = element("div", "", "path-citations");
    for (const id of sourceIds) {
      const index = graph.sources.findIndex((source) => source.id === id);
      if (index < 0) continue;
      const link = element("a", graph.sources[index].title);
      link.href = `#graph-source-${index}`;
      citations.append(link);
    }
    row.append(element("strong", product),
      element("span", ` via ${component} from ${supplier}`), citations);
    return row;
  }));
  setMatches(graph.paths);
  byId("query").textContent = graph.query;
  renderSources(byId("graph-sources"), graph.sources, "graph-source");
  byId("retrieval-summary").textContent = retrieval.error || (isSample
    ? "Illustrative plan and evidence, not recorded Microsoft-Retriever-1 output."
    : "Microsoft-Retriever-1 planning was confirmed by service activity. " +
      (retrieval.sources.length ? "Extractive evidence only." : "No source documents were returned."));
  byId("retrieval-summary").toggleAttribute("data-error", Boolean(retrieval.error));
  renderSources(byId("retrieval-sources"), retrieval.sources, "retrieval-source");
  byId("activity").replaceChildren(...(retrieval.activity.length
    ? retrieval.activity.map(({ type, detail }) => element("li", detail ? `${type}: ${detail}` : type))
    : [element("li", "No retrieval activity returned.")]));
  renderRaw("graph-raw", graph.upstream, isSample);
  renderRaw("retrieval-raw", retrieval.upstream, isSample);
  byId("retrieval-empty").hidden = true;
  byId("graph-results").hidden = byId("retrieval-results").hidden = false;
  if (graph.error || retrieval.error) {
    const failed = [graph.error && "entity graph", retrieval.error && "agentic retrieval"].filter(Boolean);
    status.textContent = `Live run incomplete: ${failed.join(" and ")}. No sample fallback was used.`;
    status.setAttribute("data-error", "");
  }
}

async function request(path, options) {
  const response = await fetch(path, options);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(typeof body?.detail === "string" ? body.detail : `Request failed (${response.status}).`);
  }
  return response.json();
}

async function run(isLive) {
  sample.disabled = live.disabled = true;
  byId("graph-results").hidden = byId("retrieval-results").hidden = true;
  byId("retrieval-empty").hidden = false;
  setMatches([]);
  status.removeAttribute("data-error");
  status.textContent = isLive ? "Querying Foundry IQ…" : "Loading sample evidence…";
  try {
    render(isLive ? await request("./api/live", {
      method: "POST",
      headers: { "X-CSRF-Token": csrf },
    }) : await request("./api/sample"));
  } catch (error) {
    status.textContent = `${error.message} Try again.`;
    status.setAttribute("data-error", "");
  } finally {
    sample.disabled = live.disabled = false;
  }
}

sample.addEventListener("click", () => run(false));
live.addEventListener("click", () => run(true));

const tabs = [byId("graph-tab"), byId("retrieval-tab")];
function selectTab(selected) {
  for (const tab of tabs) {
    const active = tab === selected;
    tab.setAttribute("aria-selected", active);
    tab.tabIndex = active ? 0 : -1;
    byId(tab.getAttribute("aria-controls")).hidden = !active;
  }
  if (selected === tabs[0]) updateGraphMap();
}

for (const tab of tabs) {
  tab.addEventListener("click", () => selectTab(tab));
  tab.addEventListener("keydown", (event) => {
    const target = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs[1]
      : ["ArrowLeft", "ArrowRight"].includes(event.key) ? tabs.find((other) => other !== tab) : null;
    if (!target) return;
    event.preventDefault();
    target.focus();
    selectTab(target);
  });
}

new ResizeObserver(([entry]) => {
  const width = entry.contentRect.width;
  if (width && (width < compactGraphWidth) !== compactGraph) updateGraphMap();
}).observe(graphMap);

try {
  const config = await request("./api/config");
  byId("question").textContent = config.question;
  byId("capability").textContent = config.live
    ? "The sample is offline. The live action queries two Azure preview APIs."
    : "Live Azure runs are disabled here. The sample uses only fictional data.";
  renderSources(byId("corpus"), config.documents, "corpus-source");
  graphEdges = config.edges ?? [];
  byId("graph-relationships").replaceChildren(...graphEdges.map(([predicate, subject, component]) =>
    element("li", `${subject} ${predicate} ${component}`)));
  byId("graph-overview").hidden = !graphEdges.length;
  if (graphMap.clientWidth) updateGraphMap();
  csrf = config.csrf;
  live.hidden = !config.live;
  sample.disabled = false;
} catch (error) {
  byId("capability").textContent = `Demo configuration unavailable. ${error.message} Reload to retry.`;
}
