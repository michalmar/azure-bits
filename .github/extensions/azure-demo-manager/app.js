const $ = (id) => document.getElementById(id);
let state;
let selected;
let reviewedJob;
let fetching = false;
let submitting = false;
let signature = "";
const running = new Set(["queued", "planning", "applying", "refreshing"]);
const labels = {
    queued: "Ve frontě", planning: "Plánování", applying: "Probíhá apply",
    refreshing: "Ověřování Azure", awaiting_approval: "Čeká na potvrzení",
    succeeded: "Dokončeno", completed_with_errors: "Dokončeno s chybami",
    failed: "Chyba", interrupted: "Přerušeno",
};

function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
}

function showError(id, message) {
    $(id).textContent = message;
    $(id).hidden = !message;
}

async function api(route, input) {
    const response = await fetch(`api/${route}`, input === undefined ? {} : {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? `HTTP ${response.status}`);
    return result;
}

function button(text, handler, disabled, className) {
    const element = node("button", text, className);
    element.type = "button";
    element.disabled = disabled;
    element.addEventListener("click", handler);
    return element;
}

function changesView(changes) {
    const list = node("div", undefined, "changes");
    for (const change of changes ?? []) {
        const row = node("div", undefined, "change");
        row.append(node("strong", change.actions.join(" → ")), node("code", change.address));
        for (const scope of change.scopes) row.append(node("small", scope));
        list.append(row);
    }
    return list;
}

function cloudLabel(demo) {
    if (!demo.terraform) return "Bez Terraformu";
    if (demo.cloud?.status === "app_exists") return "ACA prostředek existuje";
    if (demo.cloud?.status === "check_required") return "Azure: zkontrolovat stav";
    if (demo.cloud?.status === "unknown") return "Azure: ověření selhalo";
    return demo.resources ? "TF stav nalezen · Azure neověřeno" : "Bez lokálního TF stavu";
}

function render() {
    const busy = state.jobs.some((job) => running.has(job.status));
    $("refresh").disabled = busy || submitting;
    const query = $("search").value.toLowerCase().trim();
    const demos = state.demos.filter((d) => `${d.id} ${d.title} ${d.description}`.toLowerCase().includes(query));
    $("count").textContent = `${demos.length} / ${state.demos.length} dem`;
    const cards = demos.map((demo) => {
        const card = node("article", undefined, "card");
        card.append(node("h3", demo.title), node("p", demo.description, "description"));
        card.append(node("span", cloudLabel(demo), `badge ${demo.cloud?.status === "app_exists" ? "success" : ""}`));
        if (demo.cloud) card.append(node("p", `Ověřeno: ${new Date(demo.cloud.checkedAt).toLocaleString("cs-CZ")} · nejedná se o health check.`));
        if (demo.cloud?.error) card.append(node("p", demo.cloud.error, "error"));
        const target = demo.target ?? demo.profile.target;
        if (target) card.append(node("p", `${target.resourceGroup} · ${target.subscription}`, "meta"));
        if (demo.problem) card.append(node("p", demo.problem, "error"));
        if (demo.dependents.length) card.append(node("p", `Sdílená infrastruktura pro: ${demo.dependents.join(", ")}. Destroy blokován.`));
        const actions = node("div", undefined, "actions");
        if (demo.liveUrl && /^https:\/\/[^/]+\.azurecontainerapps\.io\/?$/.test(demo.liveUrl)) {
            const link = node("a", "Otevřít demo ↗");
            link.href = demo.liveUrl;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            actions.append(link);
        }
        actions.append(
            button("Postavit / upravit", () => configure(demo, "deploy"), busy || !demo.terraform || !!demo.problem, "primary"),
            button("Zrušit", () => configure(demo, "destroy"), busy || !demo.resources || !!demo.problem || demo.dependents.length > 0, "danger"),
        );
        card.append(actions);
        return card;
    });
    $("demos").replaceChildren(...cards);
    if (!cards.length) $("demos").append(node("p", "Žádné demo neodpovídá hledání.", "muted"));
    $("job-count").textContent = state.jobs.length ? `(${state.jobs.length})` : "";
    $("jobs").replaceChildren(...state.jobs.map((job) => {
        const card = node("article", undefined, "job");
        const top = node("div", undefined, "card-top");
        top.append(node("strong", `${job.operation.toUpperCase()} · ${job.demoId ?? "Azure inventory"}`), node("span", labels[job.status] ?? job.status, "badge"));
        card.append(top, node("p", job.phase ?? "Spouštění…"), node("p", new Date(job.createdAt).toLocaleString("cs-CZ"), "muted"));
        if (job.error) card.append(node("p", job.error, "error"));
        if (job.logPath) {
            const log = node("details");
            log.append(node("summary", "Soukromý lokální log a úplný Terraform plán"), node("code", job.logPath));
            card.append(log);
        }
        if (job.changes?.length) {
            const details = node("details");
            details.append(node("summary", `${job.changes.length} změn prostředků`), changesView(job.changes));
            card.append(details);
        }
        if (job.status === "awaiting_approval") {
            const expired = Date.now() - Date.parse(job.plannedAt) > 30 * 60 * 1000;
            card.append(button(expired ? "Plán vypršel" : "Zkontrolovat a potvrdit", () => review(job), busy || expired, "primary"));
        }
        const details = node("details");
        details.append(node("summary", "ID operace"), node("code", job.id));
        card.append(details);
        return card;
    }));
    if (!state.jobs.length) $("jobs").append(node("p", "Zatím žádné operace. Azure prostředky se nemění při otevření canvasu.", "muted"));
}

async function refreshState() {
    if (fetching) return;
    fetching = true;
    try {
        const next = await api("state");
        const nextSignature = JSON.stringify(next);
        state = next;
        if (signature !== nextSignature) {
            signature = nextSignature;
            render();
        }
        showError("error", "");
    } catch (error) { showError("error", error.message); }
    finally { fetching = false; }
}

function configure(demo, operation) {
    selected = { demoId: demo.id, operation };
    const target = demo.target ?? demo.profile.target ?? {};
    $("configure-title").textContent = `${operation === "destroy" ? "Zrušit" : "Postavit / upravit"} · ${demo.title}`;
    $("configure-hint").textContent = operation === "destroy"
        ? "Vznikne pouze destroy plán. Mazání začne až po samostatném potvrzení. Data a image v dedikovaném úložišti/ACR mohou být nenávratně ztracena."
        : "Vznikne pouze Terraform plán. Použijte správný image digest a současné vstupy; deploy plán s mazáním nebo náhradou prostředků je blokován. Publikaci a runtime konfiguraci řeší README dema.";
    $("subscription").value = target.subscription ?? "";
    $("resource-group").value = target.resourceGroup ?? "";
    $("var-file").replaceChildren(new Option("Žádný další soubor", ""), ...demo.varFiles.map((name) => new Option(name, name)));
    $("var-file").value = demo.profile.varFile ?? (demo.varFiles.includes("demo.tfvars") ? "demo.tfvars" : "");
    $("variables").value = JSON.stringify(demo.profile.variables ?? {}, null, 2);
    $("variable-hint").textContent = `Povinné vstupy v konfiguraci: ${demo.variables.filter((v) => v.required && !["subscription_id", "resource_group_name"].includes(v.name)).map((v) => v.name).join(", ") || "žádné další"}. Zadejte je přes tfvars nebo JSON. Volitelný image také zadejte pro vytvoření ACA.`;
    showError("form-error", "");
    $("configure").showModal();
}

function review(job) {
    reviewedJob = job.id;
    $("review-target").textContent = `${job.operation.toUpperCase()} · ${job.demoId} · ${job.target.subscription} / ${job.target.resourceGroup}`;
    $("review-log").textContent = job.logPath;
    $("review-changes").replaceChildren(changesView(job.changes));
    $("expected-phrase").textContent = `${job.operation === "destroy" ? "DESTROY" : "APPLY"} ${job.demoId} ${job.target.subscription} ${job.target.resourceGroup}`;
    $("authorized").checked = false;
    $("phrase").value = "";
    showError("review-error", "");
    $("review").showModal();
}

async function submit(event, errorId, task) {
    event.preventDefault();
    if (submitting) return;
    submitting = true;
    const submitButton = event.target.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    try { await task(); await refreshState(); }
    catch (error) { showError(errorId, error.message); }
    finally { submitting = false; submitButton.disabled = false; if (state) render(); }
}

$("plan-form").addEventListener("submit", (event) => submit(event, "form-error", async () => {
    await api("plan", {
        ...selected, target: { subscription: $("subscription").value.trim(), resourceGroup: $("resource-group").value.trim() },
        varFile: $("var-file").value, variables: JSON.parse($("variables").value),
    });
    $("configure").close();
}));
$("approve-form").addEventListener("submit", (event) => submit(event, "review-error", async () => {
    await api("approve", { jobId: reviewedJob, phrase: $("phrase").value, authorized: $("authorized").checked });
    $("review").close();
}));
$("refresh").addEventListener("click", async () => {
    $("refresh").disabled = true;
    try { await api("refresh", {}); await refreshState(); }
    catch (error) { showError("error", error.message); $("refresh").disabled = false; }
});
$("search").addEventListener("input", () => { if (state) render(); });
$("close-configure").addEventListener("click", () => $("configure").close());
$("close-review").addEventListener("click", () => $("review").close());
refreshState();
setInterval(refreshState, 2500);
